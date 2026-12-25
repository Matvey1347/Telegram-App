import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostReconciliationService } from '../telegram-channels/telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRemoteDeletionService } from '../telegram-channels/telegram-managed-post-remote-deletion.service';
import {
  deletePublishedPlacement,
  processDueDeletionBatch,
  retryDeletion,
} from './telegram-ad-sales-placement-deletion';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

/** A removal time moved while the pass was running wins over what the pass read. */
integration('Removal time moved during a due deletion (PostgreSQL)', () => {
  let db: PrismaClient;
  let userId: string;
  const workspaceIds: string[] = [];

  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    )
      throw new Error('Requires an explicitly configured localhost database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    userId = (
      await db.user.create({
        data: {
          email: `removal-moved-${randomUUID()}@example.invalid`,
          passwordHash: 'fixture',
          name: 'Synthetic QA',
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.workspace.deleteMany({
      where: { id: { in: workspaceIds.splice(0) } },
    });
  });
  afterAll(async () => {
    await db?.user.delete({ where: { id: userId } });
    await db?.$disconnect();
  });

  async function world() {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Synthetic workspace', primaryCurrency: 'UAH' },
    });
    workspaceIds.push(workspaceId);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic channel' },
    });
    return {
      workspaceId,
      memberId: member.id,
      scope: { workspaceId, telegramChannelId: channel.id },
    };
  }

  const sources = [
    {
      sourceType: 'MTPROTO' as const,
      sourceId: 'source',
      permissions: { canDeleteMessages: true },
    },
  ];

  describe('managed posts', () => {
    async function posts(
      count: number,
      data: Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = {},
    ) {
      const { scope, memberId } = await world();
      const rows: Array<{ id: string }> = [];
      for (let index = 0; index < count; index += 1)
        rows.push(
          await db.telegramManagedPost.create({
            data: {
              ...scope,
              title: 'Due post',
              text: 'Due post',
              assignedMemberId: memberId,
              status: 'PUBLISHED',
              publishedAt: ago(25),
              deleteAfterHours: 24,
              deleteAt: ago(1),
              telegramMessageIds: [`77700${index}`],
              telegramRemoteStatus: 'PUBLISHED',
              ...data,
            },
          }),
        );
      return rows.map((row) => row.id);
    }

    /** `meanwhile` runs after the post was selected, before Telegram is asked. */
    function pass(meanwhile: () => Promise<unknown>) {
      const deleteMessages = jest.fn((_input: { rawMessageIds: string[] }) =>
        Promise.resolve(new Map<number, string>()),
      );
      const deleteScheduledPost = jest.fn();
      const deletion = new TelegramManagedPostRemoteDeletionService(
        db as PrismaService,
        {
          sourcesForChannel: async () => {
            await meanwhile();
            return sources;
          },
        } as never,
        {
          connectedAccount: () => Promise.resolve({}),
          accountCredentials: () => ({}),
          mtprotoChannelReference: () => ({}),
        } as never,
        {
          getManagedPostMessages: ({
            scheduledMessageIds,
          }: {
            scheduledMessageIds: string[];
          }) =>
            Promise.resolve({
              scheduled: scheduledMessageIds.map((id) => ({ id })),
              published: [],
              recentPublished: [],
            }),
          deleteScheduledPost,
        } as never,
        {} as never,
        { deleteMessages } as never,
      );
      const service = new TelegramManagedPostReconciliationService(
        db as PrismaService,
        ...(Array.from({ length: 7 }, () => ({})) as [
          never,
          never,
          never,
          never,
          never,
          never,
          never,
        ]),
        deletion,
      );
      return {
        deleteScheduledPost,
        asked: () =>
          deleteMessages.mock.calls.flatMap(([input]) => input.rawMessageIds),
        run: () =>
          (
            service as unknown as {
              deleteDueManagedPosts: () => Promise<{
                deleted: number;
                failed: number;
              }>;
            }
          ).deleteDueManagedPosts(),
      };
    }

    it.each([
      ['extended', { deleteAfterHours: 48, deleteAt: ago(-23) }],
      ['made permanent', { deleteAfterHours: null, deleteAt: null }],
    ])('keeps a post %s after it was selected', async (_name, data) => {
      const [moved, due] = await posts(2);
      const { asked, run } = pass(() =>
        db.telegramManagedPost.update({ where: { id: moved }, data }),
      );
      expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      expect(asked()).toEqual(['777001']);
      const row = (id: string) =>
        db.telegramManagedPost.findUniqueOrThrow({ where: { id } });
      expect(await row(moved)).toMatchObject({
        ...data,
        telegramRemoteStatus: 'PUBLISHED',
        lastError: null,
      });
      expect((await row(due)).telegramRemoteStatus).toBe('AUTO_DELETED');
    });

    it('asks Telegram for nothing when the only due post was extended', async () => {
      const [moved] = await posts(1);
      const { asked, run } = pass(() =>
        db.telegramManagedPost.update({
          where: { id: moved },
          data: { deleteAfterHours: 48, deleteAt: ago(-23) },
        }),
      );
      expect(await run()).toMatchObject({ deleted: 0, failed: 0 });
      expect(asked()).toEqual([]);
    });

    it('keeps an extended post known only by its native schedule', async () => {
      const [moved] = await posts(1, {
        scheduleMode: 'TELEGRAM_NATIVE',
        telegramMessageIds: [],
        telegramScheduledMessageIds: ['301'],
      });
      const { deleteScheduledPost, run } = pass(() =>
        db.telegramManagedPost.update({
          where: { id: moved },
          data: { deleteAfterHours: 48, deleteAt: ago(-23) },
        }),
      );
      expect(await run()).toMatchObject({ deleted: 0, failed: 0 });
      expect(deleteScheduledPost).not.toHaveBeenCalled();
    });
  });

  describe('ad placements', () => {
    async function sold(count: number) {
      const { scope, workspaceId } = await world();
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic advertiser',
          settlementCurrency: 'UAH',
          status: 'IN_PROGRESS',
        },
      });
      const placements: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const post = await db.telegramPost.create({
          data: {
            ...scope,
            telegramMessageId: `88800${index}`,
            postDate: ago(26),
          },
        });
        const placement = await db.telegramAdSalePlacement.create({
          data: {
            ...scope,
            telegramAdSaleId: sale.id,
            telegramPostId: post.id,
            status: 'PUBLISHED',
            scheduledAt: ago(26),
            publishedAt: ago(26),
            plannedDeleteAt: new Date(ago(1).getTime() + index),
            deleteAfterHoursSnapshot: 24,
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            recommendedPrice: 10,
            minimumPrice: 0,
            agreedPrice: 10,
            currency: 'UAH',
          },
        });
        placements.push(placement.id);
      }
      return { workspaceId, saleId: sale.id, placements };
    }

    function lane(meanwhile: () => Promise<unknown>) {
      const deleteMessages = jest.fn(
        (
          _workspace: string,
          _channel: unknown,
          _source: string,
          _ids: string[],
        ) => Promise.resolve(),
      );
      const base = {
        prisma: db as PrismaService,
        getSaleDetails: () => Promise.resolve({}) as never,
        notifyAdDeletionDueWorkChanged: () => undefined,
      };
      const remove = (
        ...[workspaceId, placementId, options]: [
          string,
          string,
          Parameters<typeof deletePublishedPlacement>[3]?,
        ]
      ) =>
        deletePublishedPlacement(
          {
            ...base,
            deletePlacementMessagesWithMtproto: deleteMessages,
            reconcilePlacementMetrics: () => Promise.resolve({}) as never,
            sourceAccessService: {
              sourcesForChannel: async () => {
                await meanwhile();
                return sources;
              },
            } as never,
            telegramBotApiClient: {} as never,
            telegramChannelAccessService: {} as never,
          },
          workspaceId,
          placementId,
          options,
        );
      return {
        base,
        remove,
        asked: () => deleteMessages.mock.calls.flatMap(([, , , ids]) => ids),
        run: () =>
          processDueDeletionBatch({
            ...base,
            deletePublishedPlacement: remove as never,
          }),
      };
    }

    it.each([
      ['extended', { deleteAfterHoursSnapshot: 72, plannedDeleteAt: ago(-47) }],
      [
        'made permanent',
        {
          deleteAfterHoursSnapshot: null,
          isPermanentSnapshot: true,
          plannedDeleteAt: null,
        },
      ],
    ])(
      'keeps an ad %s while an earlier one of the pass is deleted',
      async (_name, data) => {
        const { placements } = await sold(2);
        const [first, moved] = placements;
        const { asked, run } = lane(() =>
          db.telegramAdSalePlacement.update({ where: { id: moved }, data }),
        );
        expect(await run()).toEqual({ processed: 1, failed: 0 });
        expect(asked()).toEqual(['888000']);
        const row = (id: string) =>
          db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } });
        expect(await row(moved)).toMatchObject({
          ...data,
          status: 'PUBLISHED',
          deletedAt: null,
          lastDeletionError: null,
        });
        expect((await row(first)).deletedAt).not.toBeNull();
      },
    );

    it('still deletes at once when a person asks', async () => {
      const { placements, saleId, workspaceId } = await sold(1);
      await db.telegramAdSalePlacement.update({
        where: { id: placements[0] },
        data: { plannedDeleteAt: ago(-1) },
      });
      const { asked, base, remove } = lane(() => Promise.resolve());
      await retryDeletion(
        {
          ...base,
          deletePublishedPlacement: remove as never,
          ensurePlacementBelongsToSale: () =>
            Promise.resolve({ id: placements[0] }) as never,
          getSale: () => Promise.resolve({}) as never,
          workspace: () => Promise.resolve(workspaceId),
        },
        userId,
        saleId,
        placements[0],
        {},
      );
      expect(asked()).toEqual(['888000']);
    });
  });
});
