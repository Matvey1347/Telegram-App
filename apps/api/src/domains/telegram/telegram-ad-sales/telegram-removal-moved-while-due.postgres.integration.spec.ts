import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramMtprotoPublicationTransport } from '@api/telegram/shared/mtproto/telegram-mtproto-publication-transport';
import type { PrismaService } from '../../../prisma/prisma.service';
import { TelegramManagedPostReconciliationService } from '../telegram-channels/telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRemoteDeleteExecutor } from '../telegram-channels/telegram-managed-post-remote-delete-executor.service';
import { TelegramManagedPostRemoteDeletionService } from '../telegram-channels/telegram-managed-post-remote-deletion.service';
import {
  deletePlacementMessagesWithMtproto,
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
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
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
      data: {
        workspaceId,
        title: 'Synthetic channel',
        telegramChatId: `-100${randomUUID()}`,
      },
    });
    return {
      workspaceId,
      memberId: member.id,
      scope: { workspaceId, telegramChannelId: channel.id },
    };
  }

  const source = (sourceType: 'BOT' | 'MTPROTO') => ({
    sourceType,
    sourceId: 'source',
    permissions: { canDeleteMessages: true },
  });
  const nothing = () => Promise.resolve();
  type Request = (ids: Array<string | number>) => Promise<unknown>;

  /** The real transport over a client that hands every deletion to `request`. */
  const transport = (request: Request) =>
    new TelegramMtprotoPublicationTransport({
      createClient: () =>
        Promise.resolve({
          invoke: ({ id }: { id: number[] }) => request(id),
        }),
      closeClient: nothing,
      resolveStoredChannel: () =>
        Promise.resolve({ peer: {}, channel: { isCreator: true } }),
    } as never);
  const refusedPeer = () =>
    Object.assign(new Error('Invalid peer'), {
      errorMessage: 'CHANNEL_INVALID',
    });

  describe('managed posts', () => {
    async function posts(
      count: number,
      data: (
        index: number,
      ) => Partial<Prisma.TelegramManagedPostUncheckedCreateInput> = () => ({}),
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
              deleteAt: new Date(ago(1).getTime() + index),
              telegramMessageIds: [`77700${index}`],
              telegramRemoteStatus: 'PUBLISHED',
              ...data(index),
            },
          }),
        );
      return rows.map((row) => row.id);
    }

    const extended = { deleteAfterHours: 48, deleteAt: ago(-23) };
    const extend = (id: string) =>
      db.telegramManagedPost.update({ where: { id }, data: extended });
    const isGone = async (id: string) =>
      (await db.telegramManagedPost.findUniqueOrThrow({ where: { id } }))
        .telegramRemoteStatus === 'AUTO_DELETED';
    const album = (from: number, size: number) =>
      Array.from({ length: size }, (_, index) => String(from + index));

    /**
     * `lookup` runs after the posts were selected. `telegram` answers every
     * deletion request and can move a term while the request is on its way.
     */
    function pass(options: {
      lookup?: () => Promise<unknown>;
      telegram?: (ids: string[], request: number) => Promise<unknown>;
      sources?: Array<ReturnType<typeof source>>;
    }) {
      const requests: string[][] = [];
      const request = async (ids: Array<string | number>) => {
        requests.push(ids.map(String));
        await options.telegram?.(ids.map(String), requests.length);
      };
      const access = {
        connectedAccount: () => Promise.resolve({}),
        accountCredentials: () => ({}),
        mtprotoChannelReference: () => ({ telegramAccessHash: '5' }),
        botTokenForSource: () => Promise.resolve('synthetic'),
        botChatId: () => '-1001',
      } as never;
      const mtproto = {
        getManagedPostMessages: (input: { scheduledMessageIds: string[] }) =>
          Promise.resolve({
            scheduled: input.scheduledMessageIds.map((id) => ({ id })),
            published: [],
            recentPublished: [],
          }),
        deleteScheduledPost: (input: { messageIds: string[] }) =>
          request(input.messageIds),
        deletePublishedMessages: (
          input: Parameters<
            TelegramMtprotoPublicationTransport['deletePublishedMessages']
          >[0],
        ) => transport(request).deletePublishedMessages(input),
      } as never;
      const bot = {
        call: (
          _token: string,
          _method: string,
          body: { message_ids: number[] },
        ) => request(body.message_ids),
        deleteMessage: (_token: string, body: { message_id: number }) =>
          request([body.message_id]),
      } as never;
      const deletion = new TelegramManagedPostRemoteDeletionService(
        db as PrismaService,
        {
          sourcesForChannel: async () => {
            await options.lookup?.();
            return options.sources ?? [source('MTPROTO')];
          },
        } as never,
        access,
        mtproto,
        {} as never,
        new TelegramManagedPostRemoteDeleteExecutor(access, bot, mtproto),
      );
      const rest = Array.from({ length: 7 }, () => ({})) as [
        never,
        never,
        never,
        never,
        never,
        never,
        never,
      ];
      const service = new TelegramManagedPostReconciliationService(
        db as PrismaService,
        ...rest,
        deletion,
      ) as unknown as { deleteDueManagedPosts: () => Promise<unknown> };
      return { requests, run: () => service.deleteDueManagedPosts() };
    }

    it.each([
      ['extended', extended],
      ['made permanent', { deleteAfterHours: null, deleteAt: null }],
    ])('keeps a post %s after it was selected', async (_name, data) => {
      const [moved, due] = await posts(2);
      const { requests, run } = pass({
        lookup: () =>
          db.telegramManagedPost.update({ where: { id: moved }, data }),
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      expect(requests).toEqual([['777001']]);
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: moved },
        }),
      ).toMatchObject({
        ...data,
        telegramRemoteStatus: 'PUBLISHED',
        lastError: null,
      });
      expect(await isGone(due)).toBe(true);
    });

    it('keeps a post extended while an earlier request of its channel runs', async () => {
      const [first, moved] = await posts(2, (index) => ({
        telegramMessageIds: album(1000 + index * 100, 100),
      }));
      const { requests, run } = pass({
        sources: [source('BOT')],
        telegram: () => extend(moved),
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      expect(requests).toEqual([album(1000, 100)]);
      expect([await isGone(first), await isGone(moved)]).toEqual([true, false]);
    });

    it('finishes a post that already lost a part of its messages', async () => {
      const [, cut] = await posts(2, (index) => ({
        telegramMessageIds: album(1000 + index * 60, 60),
      }));
      const { requests, run } = pass({
        sources: [source('BOT')],
        telegram: () => extend(cut),
      });
      expect(await run()).toMatchObject({ deleted: 2, failed: 0 });
      expect(requests.flat()).toEqual(album(1000, 120));
    });

    it.each(['BOT', 'MTPROTO'] as const)(
      'keeps a post extended while %s falls back to single messages',
      async (type) => {
        const [first, moved] = await posts(2);
        const { requests, run } = pass({
          sources: [source(type)],
          telegram: async (_ids, request) => {
            if (request > 1) return;
            await extend(moved);
            throw new Error('MESSAGE_ID_INVALID');
          },
        });
        expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
        expect(requests).toEqual([['777000', '777001'], ['777000']]);
        expect([await isGone(first), await isGone(moved)]).toEqual([
          true,
          false,
        ]);
      },
    );

    it('keeps a post extended while the channel reference is refreshed', async () => {
      const [first, moved] = await posts(2);
      const { requests, run } = pass({
        telegram: async (_ids, request) => {
          if (request > 1) return;
          await extend(moved);
          throw refusedPeer();
        },
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      expect(requests).toEqual([['777000', '777001'], ['777000']]);
      expect([await isGone(first), await isGone(moved)]).toEqual([true, false]);
    });

    it('reports no failure for a post extended while its message is refused', async () => {
      const [moved, due] = await posts(2);
      const { run } = pass({
        telegram: async (_ids, request) => {
          if (request === 1) throw new Error('MESSAGE_ID_INVALID');
          if (request > 2) return;
          await extend(moved);
          throw new Error('MESSAGE_DELETE_FORBIDDEN');
        },
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      expect([await isGone(moved), await isGone(due)]).toEqual([false, true]);
    });

    it('does not finish an extended post because another one shared a message', async () => {
      const shared = [['1'], ['1', '2'], ['3']];
      const [due, moved, refused] = await posts(3, (index) => ({
        telegramMessageIds: shared[index],
      }));
      const { requests, run } = pass({
        sources: [source('BOT')],
        telegram: async (ids, request) => {
          if (request === 1) await extend(moved);
          if (request === 1 || ids[0] === '3')
            throw new Error('Too Many Requests');
        },
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 1 });
      expect(requests).toEqual([['1', '2', '3'], ['1'], ['3']]);
      expect(await Promise.all([due, moved, refused].map(isGone))).toEqual([
        true,
        false,
        false,
      ]);
    });

    it('reports a refused request only for the posts it was about', async () => {
      const [gone, refused, moved] = await posts(3, (index) => ({
        telegramMessageIds: album(1000 + index * 100, 100),
      }));
      const { run } = pass({
        sources: [source('BOT')],
        telegram: async (_ids, request) => {
          if (request === 1) return;
          await extend(moved);
          throw new Error('Too Many Requests');
        },
      });
      expect(await run()).toMatchObject({ deleted: 1, failed: 1 });
      expect(await Promise.all([gone, refused, moved].map(isGone))).toEqual([
        true,
        false,
        false,
      ]);
    });

    it('does not report an extended post when no source can delete it', async () => {
      const [moved] = await posts(2);
      const { requests, run } = pass({
        sources: [],
        lookup: () => extend(moved),
      });
      expect(await run()).toMatchObject({ deleted: 0, failed: 1 });
      expect(requests).toEqual([]);
    });

    describe('known only by their native schedule', () => {
      const native = (count: number) =>
        posts(count, (index) => ({
          scheduleMode: 'TELEGRAM_NATIVE',
          telegramMessageIds: [],
          telegramScheduledMessageIds: [`30${index}`],
        }));

      it('keeps a post extended while an earlier one is cancelled', async () => {
        const [, moved] = await native(2);
        const { requests, run } = pass({ telegram: () => extend(moved) });
        expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
        expect(requests).toEqual([['300']]);
      });

      it('reports no failure for an extended post without any message', async () => {
        const [, moved] = await posts(2, (index) => ({
          telegramMessageIds: [],
          ...(index
            ? {}
            : {
                scheduleMode: 'TELEGRAM_NATIVE',
                telegramScheduledMessageIds: ['300'],
              }),
        }));
        const { run } = pass({ telegram: () => extend(moved) });
        expect(await run()).toMatchObject({ deleted: 1, failed: 0 });
      });

      it('counts each post once when Telegram refuses one of them', async () => {
        const [gone, , moved] = await native(3);
        const { run } = pass({
          telegram: async (_ids, request) => {
            if (request === 1) return;
            await extend(moved);
            throw new Error('Telegram unavailable');
          },
        });
        expect(await run()).toMatchObject({ deleted: 1, failed: 1 });
        expect(await isGone(gone)).toBe(true);
      });
    });
  });

  describe('ad placements', () => {
    async function sold(count: number, byBot = false) {
      const { scope, workspaceId, memberId } = await world();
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
        const managed =
          byBot &&
          (await db.telegramManagedPost.create({
            data: {
              ...scope,
              title: 'Sold post',
              assignedMemberId: memberId,
              status: 'PUBLISHED',
              publishedAt: ago(26),
              sourceType: 'BOT',
              sourceId: 'source',
              telegramMessageIds: [`88800${index}`],
              telegramIdVerificationStatus: 'VERIFIED',
            },
          }));
        const placement = await db.telegramAdSalePlacement.create({
          data: {
            ...scope,
            telegramAdSaleId: sale.id,
            telegramPostId: post.id,
            managedPostId: managed ? managed.id : null,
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

    /** `lookup` runs after the ad was read, `bot` answers a bot request. */
    function lane(
      lookup: () => Promise<unknown>,
      sources = [source('MTPROTO')],
      bot: () => Promise<unknown> = nothing,
      account: () => Promise<unknown> = nothing,
    ) {
      const requests: string[][] = [];
      const deleteMessages = (
        ...args: Parameters<typeof deletePlacementMessagesWithMtproto> extends [
          unknown,
          ...infer Rest,
        ]
          ? Rest
          : never
      ) =>
        deletePlacementMessagesWithMtproto(
          {
            encryptionService: { decrypt: () => 'synthetic' } as never,
            mtprotoClient: transport((ids) => {
              requests.push(ids.map(String));
              return account();
            }) as never,
            prisma: {
              telegramUserAccountIntegration: {
                findFirst: () =>
                  Promise.resolve({ apiId: '1', sessionEncrypted: 'x' }),
              },
            } as never,
          },
          ...args,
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
                await lookup();
                return sources;
              },
            } as never,
            telegramBotApiClient: { deleteMessage: bot } as never,
            telegramChannelAccessService: {
              botTokenForSource: () => Promise.resolve('synthetic'),
            } as never,
          },
          workspaceId,
          placementId,
          options,
        );
      return {
        base,
        remove,
        asked: () => requests.flat(),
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

    it.each([
      ['no source can delete it', [], nothing],
      [
        'the bot refuses and an account could take over',
        [source('BOT'), source('MTPROTO')],
        () => Promise.reject(new Error('Forbidden')),
      ],
    ])('records no failure for an extended ad when %s', async (...row) => {
      const [, sources, refuse] = row;
      const { placements } = await sold(1, sources.length > 0);
      const [moved] = placements;
      const extend = () =>
        db.telegramAdSalePlacement.update({
          where: { id: moved },
          data: { deleteAfterHoursSnapshot: 72, plannedDeleteAt: ago(-47) },
        });
      const { asked, run } = lane(
        sources.length ? nothing : extend,
        sources,
        () => extend().then(refuse),
      );
      expect(await run()).toEqual({ processed: 0, failed: 0 });
      expect(asked()).toEqual([]);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: moved },
        }),
      ).toMatchObject({
        deletedAt: null,
        lastDeletionAttemptAt: null,
        lastDeletionError: null,
      });
    });

    it('keeps an ad extended while the channel reference is refreshed', async () => {
      const { placements } = await sold(1);
      const [moved] = placements;
      await db.telegramChannel.updateMany({
        where: { workspaceId: { in: workspaceIds } },
        data: { telegramAccessHash: '5' },
      });
      const { asked, run } = lane(nothing, undefined, nothing, async () => {
        await db.telegramAdSalePlacement.update({
          where: { id: moved },
          data: { deleteAfterHoursSnapshot: 72, plannedDeleteAt: ago(-47) },
        });
        throw refusedPeer();
      });
      expect(await run()).toEqual({ processed: 0, failed: 0 });
      expect(asked()).toEqual(['888000']);
      expect(
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: moved },
        }),
      ).toMatchObject({ deletedAt: null, lastDeletionError: null });
    });

    it('still deletes at once when a person asks', async () => {
      const { placements, saleId, workspaceId } = await sold(1);
      await db.telegramAdSalePlacement.update({
        where: { id: placements[0] },
        data: { plannedDeleteAt: ago(-1) },
      });
      const { asked, base, remove } = lane(nothing);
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
