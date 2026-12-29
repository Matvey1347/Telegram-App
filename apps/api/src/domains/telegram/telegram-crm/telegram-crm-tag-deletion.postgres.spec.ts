import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  crmTagSelect,
  lockCrmTagSettings,
  TelegramCrmSystemTagsService,
} from './telegram-crm-system-tags.service';

const database = process.env.CRM_TAG_TEST_DATABASE_URL;
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

if (database) {
  const target = new URL(database);
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !target.pathname.endsWith('_test')
  ) {
    throw new Error(
      'CRM tag integration tests require an isolated local test database',
    );
  }
}

(database ? describe : describe.skip)('CRM tag commands on PostgreSQL', () => {
  it('renames audience tags to names already used by hidden Telegram folders', async () => {
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    const workspaceId = randomUUID();
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId }),
      context: jest.fn().mockResolvedValue({ workspaceId }),
      can: jest.fn().mockResolvedValue(true),
    };
    const service = new TelegramCrmTagCommandService(
      db as unknown as PrismaService,
      authorization as never,
    );
    try {
      await db.workspace.create({ data: { id: workspaceId, name: 'CRM tag scope test' } });
      for (const [position, audienceKey] of ['внеш', 'внут'].entries()) {
        const name = `Folder ${position}`;
        const folder = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name, systemKey: `TELEGRAM_FOLDER:account:${position}` },
        });
        const local = await db.telegramAdvertiserTag.create({
          data: { workspaceId, name: audienceKey, audienceKey },
        });
        const payload = { name, color: '#3b82f6' };
        await expect(service.updateTag('author', local.id, payload)).resolves.toMatchObject({ id: local.id, ...payload });
        await expect(service.createTag('author', payload)).resolves.toMatchObject({ id: local.id });
        await expect(db.telegramAdvertiserTag.findUnique({ where: { id: folder.id } })).resolves.toMatchObject({ name });
        await expect(db.telegramAdvertiserTag.findUnique({ where: { id: local.id } })).resolves.toMatchObject({ audienceKey });
      }
      const extra = await service.createTag('author', { name: 'Additional tag' });
      await expect(service.updateTag('author', extra.id, { name: 'Folder 0' })).rejects.toMatchObject({ status: 409 });
    } finally {
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.$disconnect();
    }
  });

  it('keeps the audience tag deleted if lazy creation read an earlier settings snapshot', async () => {
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    const workspaceId = randomUUID();
    const transactionReady = gate();
    const preflightRead = gate();
    const allowCommit = gate();
    let deletion: Promise<void> | undefined;
    try {
      await db.workspace.create({
        data: { id: workspaceId, name: 'CRM tag test' },
      });
      const external = await db.telegramAdvertiserTag.create({
        data: { workspaceId, name: 'внеш', audienceKey: 'внеш' },
      });
      const internal = await db.telegramAdvertiserTag.create({
        data: { workspaceId, name: 'внут', audienceKey: 'внут' },
        select: crmTagSelect,
      });
      deletion = db.$transaction(async (tx) => {
        await lockCrmTagSettings(tx, workspaceId);
        await tx.telegramAdvertiserTag.delete({ where: { id: external.id } });
        await tx.telegramAdCrmWorkspaceSettings.create({
          data: { workspaceId, disabledAudienceTagKeys: ['внеш'] },
        });
        transactionReady.resolve();
        await allowCommit.promise;
      });
      await Promise.race([transactionReady.promise, deletion]);
      const service = new TelegramCrmSystemTagsService({
        $transaction: (
          run: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) => db.$transaction(run),
        telegramAdvertiserTag: db.telegramAdvertiserTag,
        telegramAdCrmWorkspaceSettings: {
          findUnique: async () => {
            const beforeCommit =
              await db.telegramAdCrmWorkspaceSettings.findUnique({
                where: { workspaceId },
              });
            preflightRead.resolve();
            return beforeCommit;
          },
        },
      } as unknown as PrismaService);
      const seed = service.ensureLocalContactTags(workspaceId, [internal]);
      await Promise.race([preflightRead.promise, seed, deletion]);
      allowCommit.resolve();
      const [restored] = await Promise.all([seed, deletion]);
      expect(restored).toBe(false);
      expect(
        await db.telegramAdvertiserTag.findMany({
          where: { workspaceId },
          select: { audienceKey: true },
        }),
      ).toEqual([{ audienceKey: 'внут' }]);
    } finally {
      allowCommit.resolve();
      await deletion?.catch(() => undefined);
      await db.workspace.deleteMany({ where: { id: workspaceId } });
      await db.$disconnect();
    }
  });
});
