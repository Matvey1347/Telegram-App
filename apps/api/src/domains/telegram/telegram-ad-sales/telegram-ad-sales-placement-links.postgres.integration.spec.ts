import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaService } from '../../../prisma/prisma.service';
import { RequestContextService } from '../../../common/request-context/request-context.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import {
  attachManagedPost,
  detachManagedPost,
} from './telegram-ad-sales-placement-editing';
import { TelegramPostGroupsService } from '../telegram-channels/telegram-post-groups.service';
import { ADVERTISE_SYSTEM_GROUP_KEY } from '../telegram-channels/telegram-channels.internal';
import { TelegramPostGroupStore } from '../telegram-channels/telegram-post-group.store';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Ad Sales placement link fences in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error(
        'Explicit localhost ad_sales_qa_* scratch database required',
      );
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  it('detaches only the pinned unclaimed local draft; preserves active and uncertain delivery identity', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Placement link QA', primaryCurrency: 'PLN' },
    });
    const user = await db.user.create({
      data: {
        email: `placement-link-${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Link QA',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId: workspace.id, title: 'Link QA' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Link QA',
          settlementCurrency: 'PLN',
          status: 'RESERVED',
        },
      });
      const post = await db.telegramManagedPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          title: 'Link QA',
          assignedMemberId: member.id,
        },
      });
      const placement = await db.telegramAdSalePlacement.create({
        data: {
          workspaceId: workspace.id,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          status: 'RESERVED',
          scheduledAt: new Date('2030-07-01T12:00:00Z'),
          timezone: 'UTC',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 80,
          agreedPrice: 100,
          currency: 'PLN',
          managedPostId: post.id,
        },
      });
      const operations = (
        client: PrismaClient,
      ): Parameters<typeof detachManagedPost>[0] => ({
        prisma: client as PrismaService,
        workspace: () => Promise.resolve(workspace.id),
        appendPlacementFinancials: (row: unknown) => row,
        mapPlacement: (row: unknown) => row,
      });
      const read = () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        });
      const detach = (version: Date, client = db) =>
        detachManagedPost(
          operations(client),
          user.id,
          sale.id,
          placement.id,
          version.toISOString(),
        );

      const stale = new Date(placement.updatedAt.getTime() - 1000);
      await expect(detach(stale)).rejects.toMatchObject({ status: 409 });
      for (const status of ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] as const) {
        await second.telegramManagedPost.update({
          where: { id: post.id },
          data: { status },
        });
        await expect(detach(placement.updatedAt)).rejects.toMatchObject({
          status: 409,
        });
        expect((await read()).managedPostId).toBe(post.id);
      }
      await second.telegramManagedPost.update({
        where: { id: post.id },
        data: {
          status: 'DRAFT',
          deliveryClaimOwner: 'synthetic-owner',
          deliveryClaimExpiresAt: new Date('2020-01-01T00:00:00Z'),
        },
      });
      await expect(detach(placement.updatedAt)).rejects.toMatchObject({
        status: 409,
      });
      await second.telegramManagedPost.update({
        where: { id: post.id },
        data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
      });
      const journal = await db.telegramManagedPostSendOperation.create({
        data: {
          postId: post.id,
          workspaceId: workspace.id,
          channelId: channel.id,
          sourceType: 'BOT',
          sourceId: 'synthetic-source',
          ordinal: 0,
          payloadHash: 'fixture',
          status: 'UNKNOWN',
        },
      });
      await expect(detach(placement.updatedAt)).rejects.toMatchObject({
        status: 409,
      });
      expect((await read()).managedPostId).toBe(post.id);
      await db.telegramManagedPostSendOperation.delete({
        where: { id: journal.id },
      });

      let locked!: () => void;
      let release!: () => void;
      const entered = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const active = second.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TelegramManagedPost" WHERE id=${post.id} FOR UPDATE`;
        locked();
        await hold;
      });
      await entered;
      try {
        await expect(detach(placement.updatedAt)).rejects.toMatchObject({
          status: 409,
        });
      } finally {
        release();
        await active;
      }
      expect((await read()).managedPostId).toBe(post.id);
      await detach(placement.updatedAt);
      const detached = await read();
      expect(detached.managedPostId).toBeNull();
      expect(detached.updatedAt.getTime()).toBeGreaterThan(
        placement.updatedAt.getTime(),
      );
      expect(detached.status).toBe('RESERVED');
      expect(detached.scheduledAt).toEqual(placement.scheduledAt);
      expect(
        await db.telegramManagedPost.findUnique({ where: { id: post.id } }),
      ).toMatchObject({ status: 'DRAFT' });
      await detach(detached.updatedAt);
      expect(await read()).toEqual(detached);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  });

  it('serializes managed and raw link aliases, requires truthful publication evidence and commits group move atomically', async () => {
    const workspace = await db.workspace.create({
      data: { name: 'Placement attach QA', primaryCurrency: 'PLN' },
    });
    const user = await db.user.create({
      data: {
        email: `placement-attach-${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Link QA',
      },
    });
    try {
      const member = await db.workspaceMember.create({
        data: { workspaceId: workspace.id, userId: user.id, role: 'owner' },
      });
      const channel = await db.telegramChannel.create({
        data: {
          workspaceId: workspace.id,
          title: 'Link QA',
          username: `fixture_${randomInt(1, 999999)}`,
        },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId: workspace.id,
          advertiserName: 'Link QA',
          settlementCurrency: 'PLN',
          status: 'RESERVED',
        },
      });
      const scheduledAt = new Date('2030-07-01T12:00:00Z');
      const makePlacement = () =>
        db.telegramAdSalePlacement.create({
          data: {
            workspaceId: workspace.id,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            status: 'RESERVED',
            scheduledAt,
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            recommendedPrice: 100,
            minimumPrice: 80,
            agreedPrice: 100,
            currency: 'PLN',
          },
        });
      const makePost = (
        data: Partial<
          import('@prisma/client').Prisma.TelegramManagedPostUncheckedCreateInput
        > = {},
      ) =>
        db.telegramManagedPost.create({
          data: {
            workspaceId: workspace.id,
            telegramChannelId: channel.id,
            title: 'Link QA',
            assignedMemberId: member.id,
            ...data,
          },
        });
      const wake = jest.fn();
      const operations = (
        client: PrismaClient,
      ): Parameters<typeof attachManagedPost>[0] => {
        const prisma = client as PrismaService;
        const store = new TelegramPostGroupStore(
          prisma,
          {} as never,
          {} as never,
        );
        const groups = new TelegramPostGroupsService(
          prisma,
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          store,
        );
        return {
          prisma,
          workspace: () => Promise.resolve(workspace.id),
          ensurePlacementBelongsToSale: (workspaceId, saleId, id) =>
            client.telegramAdSalePlacement.findFirstOrThrow({
              where: { id, workspaceId, telegramAdSaleId: saleId },
              include: {
                managedPost: { select: { status: true, scheduledAt: true, scheduleMode: true, sourceType: true, sourceId: true, updatedAt: true } },
              },
            }),
          appendPlacementFinancials: (row: unknown) => row,
          mapPlacement: (row: unknown) => row,
          notifyAdDeletionDueWorkChanged: wake,
          telegramPostGroupsService: groups,
        };
      };
      const attach = (
        placement: Awaited<ReturnType<typeof makePlacement>>,
        dto: Parameters<typeof attachManagedPost>[4],
        client = db,
      ) =>
        attachManagedPost(operations(client), user.id, sale.id, placement.id, {
          ...dto,
          expectedUpdatedAt: placement.updatedAt.toISOString(),
        });
      const read = (id: string) =>
        db.telegramAdSalePlacement.findUniqueOrThrow({ where: { id } });

      const draft = await makePost();
      const [first, secondPlacement] = await Promise.all([
        makePlacement(),
        makePlacement(),
      ]);
      const race = await Promise.allSettled([
        attach(first, { managedPostId: draft.id }),
        attach(secondPlacement, { managedPostId: draft.id }, second),
      ]);
      expect(
        race.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const linked = await db.telegramAdSalePlacement.findFirstOrThrow({
        where: { managedPostId: draft.id },
      });
      expect(
        await db.telegramAdSalePlacement.count({
          where: { managedPostId: draft.id },
        }),
      ).toBe(1);
      expect(
        await db.telegramManagedPost.findUniqueOrThrow({
          where: { id: draft.id },
          include: { group: true },
        }),
      ).toMatchObject({
        group: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          systemKey: ADVERTISE_SYSTEM_GROUP_KEY,
        },
      });
      await attach(linked, { managedPostId: draft.id });
      expect(await read(linked.id)).toEqual(linked);
      expect(wake).not.toHaveBeenCalled();

      const rollPost = await makePost();
      const rollPlacement = await makePlacement();
      const failing = db.$extends({
        query: {
          telegramAdSalePlacement: {
            update() {
              throw new Error('Synthetic placement CAS failure');
            },
          },
        },
      }) as unknown as PrismaClient;
      await expect(
        attach(rollPlacement, { managedPostId: rollPost.id }, failing),
      ).rejects.toThrow('Synthetic placement CAS failure');
      expect((await read(rollPlacement.id)).managedPostId).toBeNull();
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: rollPost.id },
          })
        ).groupId,
      ).toBeNull();

      const publicationTime = new Date('2026-11-30T09:12:00Z');
      const messageId = String(randomInt(1, 2_000_000_000));
      const raw = await db.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: messageId,
          postDate: publicationTime,
        },
      });
      const published = await makePost({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: [messageId],
      });
      const history = await makePlacement();
      await attach(history, { managedPostId: published.id });
      expect(await read(history.id)).toMatchObject({
        status: 'PUBLISHED',
        telegramPostId: raw.id,
        publishedAt: publicationTime,
        managedPostId: published.id,
      });
      expect(wake).toHaveBeenCalledTimes(1);
      const duplicate = await makePlacement();
      await expect(
        attach(duplicate, { telegramPostId: raw.id }, second),
      ).rejects.toMatchObject({ status: 409 });
      expect((await read(duplicate.id)).telegramPostId).toBeNull();
      await expect(
        attach(duplicate, {
          managedPostId: published.id,
          telegramPostId: raw.id,
        }),
      ).rejects.toMatchObject({ status: 400 });

      const raw2 = await db.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: String(randomInt(1, 2_000_000_000)),
          postDate: publicationTime,
        },
      });
      const published2 = await makePost({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: [raw2.telegramMessageId],
        publishedAt: publicationTime,
      });
      const [rawPlacement, managedPlacement] = await Promise.all([
        makePlacement(),
        makePlacement(),
      ]);
      const aliasRace = await Promise.allSettled([
        attach(rawPlacement, { telegramPostId: raw2.id }),
        attach(managedPlacement, { managedPostId: published2.id }, second),
      ]);
      // NOWAIT can reject both if they each lock one alias first. A later
      // explicit retry may claim the identity, never two placements.
      if (aliasRace.every((result) => result.status === 'rejected'))
        await attach(rawPlacement, { telegramPostId: raw2.id });
      expect(
        await db.telegramAdSalePlacement.count({
          where: {
            OR: [{ telegramPostId: raw2.id }, { managedPostId: published2.id }],
          },
        }),
      ).toBe(1);

      const siblingRows = await Promise.all(
        [0, 1].map(() =>
          db.telegramPost.create({
            data: {
              workspaceId: workspace.id,
              telegramChannelId: channel.id,
              telegramMessageId: String(randomInt(1, 2_000_000_000)),
              postDate: publicationTime,
            },
          }),
        ),
      );
      await makePost({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: siblingRows.map((row) => row.telegramMessageId),
        publishedAt: publicationTime,
      });
      const [albumA, albumB] = await Promise.all([
        makePlacement(),
        makePlacement(),
      ]);
      await attach(albumA, { telegramPostId: siblingRows[0].id });
      await expect(
        attach(albumB, { telegramPostId: siblingRows[1].id }, second),
      ).rejects.toMatchObject({ status: 409 });
      expect((await read(albumB.id)).telegramPostId).toBeNull();

      const uncertainRaw = await db.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: String(randomInt(1, 2_000_000_000)),
          postDate: publicationTime,
        },
      });
      await makePost({
        status: 'SCHEDULED',
        telegramRemoteStatus: 'UNKNOWN',
        telegramMessageIds: [uncertainRaw.telegramMessageId],
        scheduledAt,
      });
      const uncertainPlacement = await makePlacement();
      await expect(
        attach(uncertainPlacement, { telegramPostId: uncertainRaw.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await read(uncertainPlacement.id)).telegramPostId).toBeNull();

      const journalRaw = await db.telegramPost.create({
        data: {
          workspaceId: workspace.id,
          telegramChannelId: channel.id,
          telegramMessageId: String(randomInt(1, 2_000_000_000)),
          postDate: publicationTime,
        },
      });
      const journalPost = await makePost({ status: 'PUBLISHING' });
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: journalPost.id,
          workspaceId: workspace.id,
          channelId: channel.id,
          sourceType: 'BOT',
          sourceId: randomUUID(),
          ordinal: 0,
          payloadHash: 'fixture',
          status: 'ACKED',
          messageIds: [journalRaw.telegramMessageId],
        },
      });
      const journalPlacement = await makePlacement();
      await expect(
        attach(journalPlacement, { telegramPostId: journalRaw.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await read(journalPlacement.id)).telegramPostId).toBeNull();

      const inconsistentRaw = await Promise.all(
        [0, 1].map(() =>
          db.telegramPost.create({
            data: {
              workspaceId: workspace.id,
              telegramChannelId: channel.id,
              telegramMessageId: String(randomInt(1, 2_000_000_000)),
              postDate: publicationTime,
            },
          }),
        ),
      );
      // A raw history link may predate the current managed projection.
      const preexisting = await makePlacement();
      await attach(preexisting, { telegramPostId: inconsistentRaw[1].id });
      const inconsistent = await makePost({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: [inconsistentRaw[0].telegramMessageId],
        publishedAt: publicationTime,
      });
      await db.telegramManagedPostSendOperation.create({
        data: {
          postId: inconsistent.id,
          workspaceId: workspace.id,
          channelId: channel.id,
          sourceType: 'BOT',
          sourceId: randomUUID(),
          ordinal: 0,
          payloadHash: 'fixture',
          status: 'ACKED',
          messageIds: [inconsistentRaw[1].telegramMessageId],
        },
      });
      const inconsistentPlacement = await makePlacement();
      await expect(
        attach(inconsistentPlacement, {
          telegramPostId: inconsistentRaw[0].id,
        }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        attach(inconsistentPlacement, { managedPostId: inconsistent.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect((await read(inconsistentPlacement.id)).managedPostId).toBeNull();

      const missing = await makePost({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: [String(randomInt(1, 2_000_000_000))],
      });
      const missingPlacement = await makePlacement();
      await expect(
        attach(missingPlacement, { managedPostId: missing.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await read(missingPlacement.id)).toMatchObject({
        status: 'RESERVED',
        publishedAt: null,
        managedPostId: null,
      });

      const local = await makePost({
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        sourceId: randomUUID(),
        scheduledAt,
      });
      const scheduled = await makePlacement();
      await attach(scheduled, { managedPostId: local.id });
      expect(await read(scheduled.id)).toMatchObject({
        status: 'SCHEDULED',
        scheduledAt,
        scheduledManagedAt: scheduledAt,
        managedPostId: local.id,
      });
      const nativeChat = `-100${randomInt(100000000, 999999999)}`;
      const nativeUser = String(randomInt(10000000, 99999999));
      await db.telegramChannel.update({
        where: { id: channel.id },
        data: { telegramChatId: nativeChat },
      });
      const nativeAccount = await db.telegramUserAccountIntegration.create({
        data: {
          workspaceId: workspace.id,
          label: 'Synthetic native receipt',
          apiId: '1',
          apiHashEncrypted: 'fixture',
          apiHashIv: 'fixture',
          apiHashAuthTag: 'fixture',
          telegramUserId: nativeUser,
          status: 'connected',
        },
      });
      const nativeIds = [String(randomInt(1, 2_000_000_000))];
      const nativeData = {
        status: 'SCHEDULED' as const,
        scheduleMode: 'TELEGRAM_NATIVE',
        sourceType: 'MTPROTO' as const,
        sourceId: nativeAccount.id,
        telegramRemoteStatus: 'SCHEDULED' as const,
        scheduledAt,
        nativeTelegramChatId: nativeChat,
        nativeTelegramUserId: nativeUser,
        telegramScheduledMessageIds: nativeIds,
      };
      const native = await makePost(nativeData);
      const nativePlacement = await makePlacement();
      await attach(nativePlacement, { managedPostId: native.id });
      expect(await read(nativePlacement.id)).toMatchObject({
        status: 'SCHEDULED',
        scheduledManagedAt: scheduledAt,
      });
      for (const corrupt of [
        { nativeTelegramChatId: `-100${randomInt(100000000, 999999999)}` },
        { nativeTelegramUserId: String(randomInt(10000000, 99999999)) },
        { telegramScheduledMessageIds: [...nativeIds, ...nativeIds] },
      ]) {
        const target = await makePost({ ...nativeData, ...corrupt });
        const next = await makePlacement();
        await expect(
          attach(next, { managedPostId: target.id }),
        ).rejects.toMatchObject({ status: 409 });
        expect((await read(next.id)).managedPostId).toBeNull();
      }

      const duplicateNative = await makePost(nativeData);
      const duplicateNativePlacement = await makePlacement();
      await expect(
        attach(duplicateNativePlacement, { managedPostId: duplicateNative.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await read(duplicateNativePlacement.id)).managedPostId,
      ).toBeNull();

      const wrong = await makePost({
        status: 'SCHEDULED',
        scheduleMode: 'LOCAL',
        sourceType: 'BOT',
        sourceId: randomUUID(),
        scheduledAt: new Date(scheduledAt.getTime() + 60_000),
      });
      const wrongPlacement = await makePlacement();
      await expect(
        attach(wrongPlacement, { managedPostId: wrong.id }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await read(wrongPlacement.id)).toMatchObject({
        status: 'RESERVED',
        managedPostId: null,
      });
      const auth = new WorkspaceAuthorizationService(
        db as PrismaService,
        new RequestContextService(),
        { headers: { 'x-workspace-id': workspace.id } } as never,
      );
      const http = new TelegramAdSalesHttpAuthorizationService(
        db as PrismaService,
        auth,
      );
      const deniedPlacement = await makePlacement();
      const deniedPost = await makePost();
      await http.requireSale(user.id, sale.id, 'edit');
      await second.workspaceMember.update({
        where: { id: member.id },
        data: { role: 'member' },
      });
      await expect(
        attachManagedPost(
          operations(db),
          user.id,
          sale.id,
          deniedPlacement.id,
          {
            managedPostId: deniedPost.id,
            expectedUpdatedAt: deniedPlacement.updatedAt.toISOString(),
          },
          http.placementEditFence(user.id, sale.id, deniedPlacement.id),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect((await read(deniedPlacement.id)).managedPostId).toBeNull();
      expect(
        (
          await db.telegramManagedPost.findUniqueOrThrow({
            where: { id: deniedPost.id },
          })
        ).groupId,
      ).toBeNull();
      await expect(
        detachManagedPost(
          operations(db),
          user.id,
          sale.id,
          linked.id,
          linked.updatedAt.toISOString(),
          http.placementEditFence(user.id, sale.id, linked.id),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect((await read(linked.id)).managedPostId).toBe(draft.id);
    } finally {
      await db.workspace.delete({ where: { id: workspace.id } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
