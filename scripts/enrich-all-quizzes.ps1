<#
.SYNOPSIS
    Enriches all existing quizzes that still have unenriched questions (isEnriched = false).
    Calls the deployed (or local) /api/admin/quizzes/{id}/enrich endpoint sequentially so
    already-enriched questions are never enriched again and the live site stays responsive.

.EXAMPLE
    # Preview counts without calling Gemini (dry run)
    .\scripts\enrich-all-quizzes.ps1 -BaseUrl "https://your-domain.com/ard" -DryRun

.EXAMPLE
    # Enrich all quizzes with pending questions (safe for live site)
    .\scripts\enrich-all-quizzes.ps1 -BaseUrl "https://your-domain.com/ard"

.EXAMPLE
    # Enrich a single quiz first as a test
    .\scripts\enrich-all-quizzes.ps1 -BaseUrl "https://your-domain.com/ard" -QuizIds 12 -BatchSize 6 -DelaySec 3

.EXAMPLE
    # Local dev server
    .\scripts\enrich-all-quizzes.ps1 -BaseUrl "http://localhost:3000/ard"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$BaseUrl = "",

    [Parameter(Mandatory = $false)]
    [int[]]$QuizIds = @(),

    [Parameter(Mandatory = $false)]
    [ValidateRange(1, 25)]
    [int]$BatchSize = 6,

    [Parameter(Mandatory = $false)]
    [ValidateRange(0, 60)]
    [int]$DelaySec = 3,

    [Parameter(Mandatory = $false)]
    [int]$MaxRetries = 3,

    [Parameter(Mandatory = $false)]
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# --- Setup logging ---
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptDir
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$logFile = Join-Path $scriptDir "enrich-all-$timestamp.log"

function Write-Log {
    param(
        [string]$Message,
        [string]$Color = "Gray"
    )
    $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
    Write-Host $line -ForegroundColor $Color
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

function Get-QuizStatusFromDb {
    param([string]$RootDir)

    $js = @'
const path = require('path');
const fs = require('fs');

// Load .env manually (no extra dependencies)
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const pg = require('pg');

(async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });
  try {
    const quizzes = await prisma.quiz.findMany({
      orderBy: [{ chapterId: 'asc' }, { order: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        chapterId: true,
        chapter: { select: { name: true } },
        _count: { select: { questions: true } },
      },
    });
    const pendingGrouped = await prisma.question.groupBy({
      by: ['quizId'],
      where: { isEnriched: false },
      _count: { _all: true },
    });
    const pendingMap = new Map(pendingGrouped.map(g => [g.quizId, g._count._all]));
    const rows = quizzes.map(q => {
      const total = q._count.questions;
      const pending = pendingMap.get(q.id) || 0;
      return {
        id: q.id,
        name: q.name,
        chapterId: q.chapterId,
        chapterName: q.chapter ? q.chapter.name : '',
        total,
        enriched: total - pending,
        pending,
      };
    });
    process.stdout.write(JSON.stringify(rows));
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
'@

    Push-Location $RootDir
    try {
        $json = $js | node -
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to read quiz status from database (node exit code $LASTEXITCODE)."
        }
        return ($json | ConvertFrom-Json)
    } finally {
        Pop-Location
    }
}

Write-Log "=== Bulk Quiz Enrichment Script Started ===" "Cyan"
Write-Log "Log file: $logFile" "DarkGray"

# --- 1. Gather quiz list (read-only from DB) ---
if ($QuizIds.Count -gt 0 -and -not $DryRun) {
    try {
        $allQuizzes = @(Get-QuizStatusFromDb -RootDir $repoRoot)
        $targetQuizzes = @($allQuizzes | Where-Object { $QuizIds -contains $_.id })
    } catch {
        Write-Log "Could not read DB directly; falling back to provided QuizIds: $($QuizIds -join ', ')" "Yellow"
        $targetQuizzes = @($QuizIds | ForEach-Object {
            [PSCustomObject]@{
                id          = $_
                name        = "Quiz $_"
                chapterName = ""
                total       = -1
                enriched    = -1
                pending     = -1
            }
        })
    }
} else {
    Write-Log "Reading quiz enrichment status from database (read-only)..." "Cyan"
    $allQuizzes = @(Get-QuizStatusFromDb -RootDir $repoRoot)
    if ($QuizIds.Count -gt 0) {
        $targetQuizzes = @($allQuizzes | Where-Object { $QuizIds -contains $_.id })
    } else {
        $targetQuizzes = $allQuizzes
    }
}

# Print summary table
$pendingQuizzes = @($targetQuizzes | Where-Object { $_.pending -ne 0 })
$totalPendingQuestions = ($pendingQuizzes | Where-Object { $_.pending -gt 0 } | Measure-Object -Property pending -Sum).Sum
if ($null -eq $totalPendingQuestions) { $totalPendingQuestions = 0 }

Write-Host ""
Write-Host "Quiz Enrichment Summary:" -ForegroundColor White
$targetQuizzes |
    Select-Object @{N='QuizId';E={$_.id}}, @{N='Chapter';E={$_.chapterName}}, @{N='Quiz';E={$_.name}}, Total, Enriched, Pending |
    Format-Table -AutoSize

Write-Log "Total quizzes scanned: $($targetQuizzes.Count) | Quizzes with pending questions: $($pendingQuizzes.Count) | Pending questions: $totalPendingQuestions" "Cyan"

if ($pendingQuizzes.Count -eq 0) {
    Write-Log "Nothing to enrich. All scanned quizzes are already 100% enriched!" "Green"
    exit 0
}

if ($DryRun) {
    Write-Log "DryRun enabled — no API calls or database writes performed." "Yellow"
    exit 0
}

# --- 2. BaseUrl & Admin Login ---
if ([string]::IsNullOrWhiteSpace($BaseUrl)) {
    $BaseUrl = Read-Host "Enter BaseUrl (e.g. https://your-domain.com/ard or http://localhost:3000/ard)"
}
$BaseUrl = $BaseUrl.Trim().TrimEnd('/')
if ([string]::IsNullOrWhiteSpace($BaseUrl)) {
    throw "BaseUrl is required."
}

$securePwd = Read-Host "Enter ADMIN_PASSWORD for $BaseUrl" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
try {
    $adminPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
} finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

Write-Log "Logging in to $BaseUrl/api/auth/login ..." "Cyan"
$loginBody = @{ password = $adminPassword } | ConvertTo-Json -Compress
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession

try {
    $loginRes = Invoke-RestMethod -Uri "$BaseUrl/api/auth/login" -Method POST -ContentType "application/json" -Body $loginBody -WebSession $session -TimeoutSec 30
    if (-not $loginRes.success) {
        throw "Login returned success=false."
    }
    Write-Log "Admin login successful." "Green"
} catch {
    Write-Log "Admin login failed: $($_.Exception.Message)" "Red"
    exit 1
} finally {
    $adminPassword = $null
}

# --- 3. Enrich quizzes sequentially, batch by batch ---
$completedQuizzes = 0
$skippedQuizzes = 0
$totalEnrichedThisRun = 0
$bodyJson = @{ batchSize = $BatchSize } | ConvertTo-Json -Compress

foreach ($quiz in $pendingQuizzes) {
    $qId = $quiz.id
    $qLabel = "Quiz #$qId ($($quiz.name))"
    Write-Log "---> Starting $qLabel | Pending: $($quiz.pending)" "Cyan"

    $endpoint = "$BaseUrl/api/admin/quizzes/$qId/enrich"
    $prevRemaining = [int]::MaxValue
    $stuckCount = 0
    $quizDone = $false

    while (-not $quizDone) {
        $resp = $null
        $attempt = 0

        while ($attempt -le $MaxRetries) {
            try {
                $resp = Invoke-RestMethod `
                    -Uri $endpoint `
                    -Method POST `
                    -ContentType "application/json" `
                    -Body $bodyJson `
                    -WebSession $session `
                    -TimeoutSec 180
                break
            } catch {
                $attempt++
                $errMsg = $_.Exception.Message
                if ($attempt -gt $MaxRetries) {
                    Write-Log "  [ERROR] $qLabel failed after $MaxRetries retries: $errMsg. Skipping to next quiz." "Red"
                    $skippedQuizzes++
                    $quizDone = $true
                    break
                }
                $backoff = 5 * $attempt * $attempt # 5s, 20s, 45s
                Write-Log "  [RETRY $attempt/$MaxRetries] $qLabel error: $errMsg. Waiting ${backoff}s..." "Yellow"
                Start-Sleep -Seconds $backoff
            }
        }

        if ($quizDone -or $null -eq $resp) { break }

        if (-not $resp.success) {
            Write-Log "  [ERROR] $qLabel API returned error: $($resp.error). Skipping to next quiz." "Red"
            $skippedQuizzes++
            break
        }

        $enrichedInChunk = [int]$resp.enrichedInChunk
        $remaining = [int]$resp.remaining
        $total = [int]$resp.total
        $totalEnrichedThisRun += $enrichedInChunk

        Write-Log "  [OK] $qLabel | +$enrichedInChunk enriched | $remaining/$total remaining" "Green"

        if ($resp.allCompleted -or $remaining -le 0) {
            Write-Log "<--- Completed $qLabel" "Green"
            $completedQuizzes++
            $quizDone = $true
            break
        }

        # Guard against infinite loop if Gemini omits a question ID
        if ($enrichedInChunk -eq 0 -or $remaining -ge $prevRemaining) {
            $stuckCount++
            if ($stuckCount -ge 2) {
                Write-Log "  [STUCK] $qLabel made no progress twice in a row ($remaining remaining). Skipping to next quiz." "Yellow"
                $skippedQuizzes++
                $quizDone = $true
                break
            }
            Write-Log "  [WARN] $qLabel made no progress ($stuckCount/2). Retrying batch once..." "Yellow"
        } else {
            $stuckCount = 0
        }

        $prevRemaining = $remaining

        if ($DelaySec -gt 0) {
            Start-Sleep -Seconds $DelaySec
        }
    }
}

Write-Host ""
Write-Log "=== Finished! Completed quizzes: $completedQuizzes | Skipped/Stuck: $skippedQuizzes | Questions enriched this run: $totalEnrichedThisRun ===" "Cyan"
Write-Log "Full log saved to: $logFile" "DarkGray"
