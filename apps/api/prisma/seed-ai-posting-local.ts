import * as bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Seeds the isolated local AI-posting database (never a snapshot of production):
 * one owner, one workspace, one test channel and its AI-posting settings with a
 * small generation budget. Deliberately does not load any .env file, and refuses
 * everything except a dedicated database on the local Docker server.
 */
const ISOLATED_DATABASE = /^[a-z][a-z0-9_]{0,62}$/u;
const SHARED_DATABASES = new Set(['telegram_system', 'postgres']);
export const AI_POSTING_LOCAL_EMAIL = 'owner@nexeloq.local';
const WORKSPACE_ID = 'local-ai-posting-workspace';
const CHANNEL_ID = 'local-ai-posting-channel';

export function assertIsolatedLocalDatabase(databaseUrl: string | undefined) {
  if (!databaseUrl) throw new Error('DATABASE_URL is not defined');
  const url = new URL(databaseUrl);
  const name = url.pathname.replace(/^\//u, '');
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !ISOLATED_DATABASE.test(name) ||
    SHARED_DATABASES.has(name)
  ) {
    throw new Error(
      'AI-posting seed runs only on a dedicated database of the local Docker server',
    );
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertIsolatedLocalDatabase(databaseUrl);
  const password = process.env.AI_POSTING_ADMIN_PASSWORD;
  if (!password || password.length < 12)
    throw new Error('AI_POSTING_ADMIN_PASSWORD must be at least 12 characters');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const passwordHash = await bcrypt.hash(password, 10);
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { email: AI_POSTING_LOCAL_EMAIL },
        update: { passwordHash },
        create: {
          email: AI_POSTING_LOCAL_EMAIL,
          name: 'Local owner',
          passwordHash,
          locale: 'ru',
        },
      });
      const workspace = await tx.workspace.upsert({
        where: { id: WORKSPACE_ID },
        update: {},
        create: { id: WORKSPACE_ID, name: 'Local AI posting' },
      });
      await tx.workspaceMember.upsert({
        where: {
          workspaceId_userId: { workspaceId: workspace.id, userId: user.id },
        },
        update: { role: 'owner' },
        create: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      });
      const channel = await tx.telegramChannel.upsert({
        where: { id: CHANNEL_ID },
        update: {},
        create: {
          id: CHANNEL_ID,
          workspaceId: workspace.id,
          title: 'Тестовый канал (локально)',
          description: 'Локальный канал без Telegram: только для проверки AI-постов.',
          language: 'ru',
          niche: 'Полезные советы',
          isTest: true,
          autoSyncEnabled: false,
          createdByUserId: user.id,
        },
      });
      await tx.telegramAiPostingSettings.upsert({
        where: { telegramChannelId: channel.id },
        update: {},
        create: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          configuration: {},
          mode: 'TEST',
          autopilotEnabled: false,
          aiDailyBudget: 1,
          aiMonthlyBudget: 5,
        },
      });
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
