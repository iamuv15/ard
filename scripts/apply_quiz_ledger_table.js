const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
require('dotenv').config();

const rawUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
const sessionUrl = rawUrl.replace(':6543/', ':5432/');
const adapter = new PrismaPg({ connectionString: sessionUrl, ssl: { rejectUnauthorized: false } });
const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('Creating ChapterQuizLedger table safely...');
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS public."ChapterQuizLedger" (
      "id" SERIAL NOT NULL,
      "chapterId" INTEGER NOT NULL,
      "questionCount" INTEGER NOT NULL DEFAULT 0,
      "totalFacts" INTEGER NOT NULL DEFAULT 0,
      "factsJson" JSONB NOT NULL,
      "topicsSummary" JSONB,
      "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "ChapterQuizLedger_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "ChapterQuizLedger_chapterId_fkey" FOREIGN KEY ("chapterId")
        REFERENCES public."Chapter"("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "ChapterQuizLedger_chapterId_key"
    ON public."ChapterQuizLedger"("chapterId");
  `);

  console.log('ChapterQuizLedger table verified successfully.');
}

main()
  .catch(err => {
    console.error('Migration failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
