import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramCrmChatReceipts } from './telegram-crm-chat-receipts.service';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('CRM chat receipt cleanup with real PostgreSQL', () => {
  let prisma: PrismaClient;
  const marker = `ZZ-380-${randomUUID()}`;
  const now = new Date('2026-12-21T12:00:00Z');
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400000);

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    prisma = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await prisma.$connect();
  });
  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "TelegramCrmChatOperation" WHERE "workspaceId" = ${marker}`;
    await prisma.$disconnect();
  });

  it('drops old confirmed TEXT, keeps UNKNOWN and fresh TEXT, other kinds keep 30 days', async () => {
    // FK to the account integration is irrelevant to retention: skip it for this session only.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      const run = (
        name: string,
        kind: string,
        status: string,
        age: number,
      ) =>
        tx.$executeRaw`INSERT INTO "TelegramCrmChatOperation"
          (id, "workspaceId", "operationId", "actorUserId", "conversationId", "mtprotoAccountId", kind, "requestFingerprint", status, request, "createdAt", "updatedAt")
          VALUES (${`${marker}-${name}`}, ${marker}, ${name}, 'a', 'c', 'acc', ${kind}, 'f', ${status}, '{}'::jsonb, ${daysAgo(age)}, ${daysAgo(age)})`;
      await run('old-text-confirmed', 'TEXT', 'CONFIRMED', 10);
      await run('old-text-unknown', 'TEXT', 'UNKNOWN', 10);
      await run('fresh-text-confirmed', 'TEXT', 'CONFIRMED', 2);
      await run('edit-15d', 'EDIT', 'CONFIRMED', 15);
      await run('edit-40d', 'EDIT', 'CONFIRMED', 40);
    });
    await new TelegramCrmChatReceipts(prisma as never).cleanup(now);
    const left = await prisma.telegramCrmChatOperation.findMany({
      where: { workspaceId: marker },
      select: { operationId: true },
    });
    expect(left.map((r) => r.operationId).sort()).toEqual([
      'edit-15d',
      'fresh-text-confirmed',
      'old-text-unknown',
    ]);
  });
});
