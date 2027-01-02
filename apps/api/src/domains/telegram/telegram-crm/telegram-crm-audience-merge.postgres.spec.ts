import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramCrmContactMergeService } from './telegram-crm-contact-merge.service';

const database =
  process.env.CRM_TAG_TEST_DATABASE_URL ??
  process.env.PUBLICATION_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/(_qa_|_test$)/.test(target.pathname)
  ) {
    throw new Error(
      'CRM audience tests require an isolated local test database',
    );
  }
}

(database ? describe : describe.skip)(
  'audience tags during contact merge on PostgreSQL',
  () => {
    it.each([true, false])(
      'keeps the manual audience (target is manual: %s)',
      async (targetIsManual) => {
        const db = testPrismaClient({
          adapter: new PrismaPg({ connectionString: database! }),
        });
        const suffix = randomUUID();
        const workspaceId = `zz-merge-${suffix}`;
        const userId = `zz-user-${suffix}`;
        try {
          await db.workspace.create({
            data: { id: workspaceId, name: 'ZZ merge test' },
          });
          await db.user.create({
            data: {
              id: userId,
              email: `zz-${suffix}@example.test`,
              name: 'ZZ',
              passwordHash: 'unused',
            },
          });
          const target = await db.telegramAdvertiser.create({
            data: { workspaceId, displayName: 'ZZ target' },
          });
          const source = await db.telegramAdvertiser.create({
            data: { workspaceId, displayName: 'ZZ source' },
          });
          const internal = await db.telegramAdvertiserTag.create({
            data: { workspaceId, name: 'внут', audienceKey: 'внут' },
          });
          const external = await db.telegramAdvertiserTag.create({
            data: { workspaceId, name: 'внеш', audienceKey: 'внеш' },
          });
          await db.telegramAdvertiserTagAssignment.createMany({
            data: [
              {
                workspaceId,
                advertiserId: target.id,
                tagId: internal.id,
                assignedByUserId: targetIsManual ? userId : null,
              },
              {
                workspaceId,
                advertiserId: source.id,
                tagId: external.id,
                assignedByUserId: userId,
              },
            ],
          });
          const auth = {
            requireEditContact: jest.fn().mockResolvedValue(workspaceId),
            refreshEditScope: jest.fn().mockResolvedValue({ workspaceId }),
          };
          const service = new TelegramCrmContactMergeService(
            db as never,
            auth as never,
            { emit: jest.fn() } as never,
          );
          await service.merge(userId, target.id, source.id);
          expect(
            (
              await db.telegramAdvertiserTagAssignment.findMany({
                where: { workspaceId, advertiserId: target.id },
                select: { tagId: true },
              })
            ).map(({ tagId }) => tagId),
          ).toEqual([targetIsManual ? internal.id : external.id]);
        } finally {
          await db.workspace.deleteMany({ where: { id: workspaceId } });
          await db.user.deleteMany({ where: { id: userId } });
          await db.$disconnect();
        }
      },
    );
  },
);
