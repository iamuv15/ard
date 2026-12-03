const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
require('dotenv').config();

const rawUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
const sessionUrl = rawUrl.replace(':6543/', ':5432/');
const adapter = new PrismaPg({ connectionString: sessionUrl, ssl: { rejectUnauthorized: false } });
const prisma = new PrismaClient({ adapter });

// Curated popular, widely tested ARD abbreviations ONLY (exact high-yield acronyms)
const POPULAR_ABBREVIATIONS = [
  { pattern: /electrical conductivity/i, aliases: ['EC'] },
  { pattern: /cation exchange capacity/i, aliases: ['CEC'] },
  { pattern: /anion exchange capacity/i, aliases: ['AEC'] },
  { pattern: /exchangeable sodium percentage/i, aliases: ['ESP'] },
  { pattern: /sodium adsorption ratio/i, aliases: ['SAR'] },
  { pattern: /residual sodium carbonate/i, aliases: ['RSC'] },
  { pattern: /soil pH|potential of hydrogen/i, aliases: ['pH'] },
  { pattern: /organic matter/i, aliases: ['SOM', 'OM'] },
  { pattern: /soil organic carbon/i, aliases: ['SOC'] },
  { pattern: /carbon[:\s-]*nitrogen|c\s*[:\/]\s*n ratio/i, aliases: ['C:N', 'C/N Ratio', 'CN Ratio'] },
  { pattern: /bulk density/i, aliases: ['BD'] },
  { pattern: /particle density/i, aliases: ['PD'] },
  { pattern: /field capacity/i, aliases: ['FC'] },
  { pattern: /permanent wilting point/i, aliases: ['PWP'] },
  { pattern: /available water capacity|plant available water/i, aliases: ['AWC', 'PAW'] },
  { pattern: /water use efficiency/i, aliases: ['WUE'] },
  { pattern: /universal soil loss equation/i, aliases: ['USLE'] },
  { pattern: /land capability classification/i, aliases: ['LCC'] },
  { pattern: /biological nitrogen fixation/i, aliases: ['BNF'] },
  { pattern: /integrated nutrient management/i, aliases: ['INM'] },
  { pattern: /farm yard manure|farmyard manure/i, aliases: ['FYM'] },
  { pattern: /diammonium phosphate/i, aliases: ['DAP'] },
  { pattern: /single super phosphate|single superphosphate/i, aliases: ['SSP'] },
  { pattern: /muriate of potash/i, aliases: ['MOP'] },
  { pattern: /sulphate of potash|sulfate of potash/i, aliases: ['SOP'] },
  { pattern: /foot and mouth disease/i, aliases: ['FMD'] },
  { pattern: /hemorrhagic septicemia|haemorrhagic septicaemia/i, aliases: ['HS'] },
  { pattern: /black quarter/i, aliases: ['BQ'] },
  { pattern: /artificial insemination/i, aliases: ['AI'] },
  { pattern: /solid not fat|solids[- ]not[- ]fat/i, aliases: ['SNF'] },
  { pattern: /feed conversion ratio/i, aliases: ['FCR'] },
  { pattern: /total digestible nutrients/i, aliases: ['TDN'] },
  { pattern: /dry matter intake/i, aliases: ['DMI'] },
  { pattern: /crude protein/i, aliases: ['CP'] },
  { pattern: /digestible crude protein/i, aliases: ['DCP'] },
  { pattern: /deep litter system/i, aliases: ['DLS'] },
  { pattern: /national dairy development board/i, aliases: ['NDDB'] },
  { pattern: /national livestock mission/i, aliases: ['NLM'] },
  { pattern: /rashtriya gokul mission/i, aliases: ['RGM'] },
  { pattern: /biological oxygen demand|biochemical oxygen demand/i, aliases: ['BOD'] },
  { pattern: /chemical oxygen demand/i, aliases: ['COD'] },
  { pattern: /vesicular arbuscular mycorrhiza/i, aliases: ['VAM'] },
  { pattern: /blue green algae/i, aliases: ['BGA'] },
  { pattern: /phosphorus solubilizing bacteria/i, aliases: ['PSB'] },
  { pattern: /diethylene triamine pentaacetic acid/i, aliases: ['DTPA'] },
  { pattern: /high temperature short time/i, aliases: ['HTST'] },
  { pattern: /low temperature long time/i, aliases: ['LTLT'] },
  { pattern: /ultra high temperature/i, aliases: ['UHT'] },
  { pattern: /embryo transfer technology/i, aliases: ['ETT'] },
  { pattern: /multiple ovulation and embryo transfer/i, aliases: ['MOET'] },
  { pattern: /national programme for organic production/i, aliases: ['NPOP'] },
  { pattern: /zero budget natural farming/i, aliases: ['ZBNF'] },
  { pattern: /crown root initiation/i, aliases: ['CRI'] },
  { pattern: /variable rate technology/i, aliases: ['VRT'] },
  { pattern: /high density planting/i, aliases: ['HDP'] },
  { pattern: /total soluble solids/i, aliases: ['TSS'] },
  { pattern: /plant growth regulator/i, aliases: ['PGR'] },
  { pattern: /krishi vigyan kendra/i, aliases: ['KVK'] },
  { pattern: /seed replacement rate/i, aliases: ['SRR'] },
  { pattern: /seed multiplication ratio/i, aliases: ['SMR'] }
];

async function main() {
  console.log('1. Enabling pg_trgm extension...');
  await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);

  console.log('2. Adding aliases column & trigram index on ChapterConcept...');
  await prisma.$executeRawUnsafe(`
    ALTER TABLE public."ChapterConcept"
    ADD COLUMN IF NOT EXISTS "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "ChapterConcept_term_trgm_idx"
    ON public."ChapterConcept" USING gin ("term" gin_trgm_ops);
  `);

  console.log('3. Creating ChapterRevisionAsset table...');
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS public."ChapterRevisionAsset" (
      "id" SERIAL PRIMARY KEY,
      "chapterId" INTEGER NOT NULL REFERENCES public."Chapter"("id") ON DELETE CASCADE,
      "topic" TEXT NOT NULL,
      "assetType" TEXT NOT NULL DEFAULT 'TABLE',
      "title" TEXT NOT NULL,
      "subtitle" TEXT,
      "payloadJson" JSONB NOT NULL,
      "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
      "order" INTEGER NOT NULL DEFAULT 0,
      "isPublished" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "ChapterRevisionAsset_chapterId_topic_idx"
    ON public."ChapterRevisionAsset"("chapterId", "topic");
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "ChapterRevisionAsset_chapterId_isPublished_idx"
    ON public."ChapterRevisionAsset"("chapterId", "isPublished");
  `);

  console.log('4. Backfilling popular abbreviations on existing ChapterConcept rows...');
  const concepts = await prisma.$queryRawUnsafe(`
    SELECT id, term, aliases FROM public."ChapterConcept"
  `);

  let updated = 0;
  for (const c of concepts) {
    const matchedAliases = new Set(Array.isArray(c.aliases) ? c.aliases : []);
    for (const rule of POPULAR_ABBREVIATIONS) {
      if (rule.pattern.test(c.term)) {
        for (const a of rule.aliases) matchedAliases.add(a);
      }
    }
    // Also detect parenthesized acronyms already inside term names e.g. "Electrical Conductivity (EC)"
    const parenMatch = c.term.match(/\(([A-Z0-9:/-]{2,8})\)/g);
    if (parenMatch) {
      for (const m of parenMatch) {
        matchedAliases.add(m.replace(/[()]/g, ''));
      }
    }

    const nextAliases = Array.from(matchedAliases);
    if (nextAliases.length > (c.aliases?.length || 0)) {
      await prisma.$executeRawUnsafe(
        `UPDATE public."ChapterConcept" SET "aliases" = $1::text[] WHERE id = $2`,
        nextAliases,
        c.id
      );
      updated++;
    }
  }

  console.log(`✅ Done! Indexed & backfilled popular abbreviations for ${updated} of ${concepts.length} concepts.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('❌ Migration failed:', err);
  process.exit(1);
});
