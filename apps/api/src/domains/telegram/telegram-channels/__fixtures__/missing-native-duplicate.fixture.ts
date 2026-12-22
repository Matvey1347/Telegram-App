import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { downloadTelegramPublishImage } from '@api/telegram/shared/mtproto/telegram-mtproto-publish-image';
import { TelegramManagedPostIdentityService } from '../telegram-managed-post-identity.service';
import { TelegramManagedPostPresentationService } from '../telegram-managed-post-presentation.service';
import { TelegramMissingNativeDuplicateService } from '../telegram-missing-native-duplicate.service';
import { TelegramPublicationSchedulesService } from '../telegram-publication-schedules.service';
import { TelegramRemoteScheduledPostImportService } from '../telegram-remote-scheduled-post-import.service';
import { postcard } from './postcard-image.fixture';

export const day = 86_400_000;
/** Small and equally sized, so a refusal is about the picture and tests stay fast. */
export const photo = (options: Parameters<typeof postcard>[0] = {}) =>
  postcard({ width: 320, ...options });
/** The spec must mock this module. */
export const storedPhoto = jest.mocked(downloadTelegramPublishImage);

/** A stale future duplicate (101), its published copy (907) and an unrelated post (102). */
export async function missingDuplicateFixture(
  db: PrismaClient,
  cleanup: Array<() => Promise<unknown>>,
  captionIdentity: string | null,
) {
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@example.invalid`,
      name: 'Owner',
      passwordHash: 'fixture',
    },
  });
  const workspace = await db.workspace.create({
    data: { name: 'Missing native test', timezone: 'Europe/Kyiv' },
  });
  const workspaceId = workspace.id;
  cleanup.push(async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.user.delete({ where: { id: user.id } });
  });
  const member = await db.workspaceMember.create({
    data: { workspaceId, userId: user.id, role: 'owner' },
  });
  const channel = await db.telegramChannel.create({
    data: {
      workspaceId,
      assignedMemberId: member.id,
      title: 'Fixture',
      telegramChatId: '512',
      autoSyncEnabled: false,
    },
  });
  const schedule = await db.telegramPublicationSchedule.create({
    data: {
      workspaceId,
      name: 'Organic schedule',
      channelAssignments: { create: { workspaceId, channelId: channel.id } },
      slots: { create: { title: 'Daily', time: '09:10', kind: 'CONTENT' } },
    },
    include: { slots: true },
  });
  const calendar = new TelegramPublicationSchedulesService(
    db as never,
    { resolveWorkspaceIdForUser: async () => workspaceId } as never,
    {} as never,
  );
  const occurrences = () =>
    calendar.occurrences(user.id, channel.id, {
      from: new Date(Date.now() + day).toISOString(),
      to: new Date(Date.now() + 4 * day).toISOString(),
    });
  const [target, neighbour] = await occurrences();
  const content = {
    text: '**Fixture** [caption](https://example.test/offer)',
    imageUrls: ['https://example.test/card.jpg'],
  };
  const common = {
    ...content,
    workspaceId,
    telegramChannelId: channel.id,
    assignedMemberId: member.id,
    title: 'Fixture caption',
    sourceType: 'MTPROTO' as const,
    sourceId: 'original',
    scheduleMode: 'TELEGRAM_NATIVE',
  };
  const stale = await db.telegramManagedPost.create({
    data: {
      ...common,
      status: 'SCHEDULED',
      telegramRemoteStatus: 'MISSING',
      telegramIdVerificationStatus: 'MISSING',
      telegramScheduledMessageIds: ['101'],
      scheduledAt: new Date(target.scheduledAt),
      publicationSlotId: schedule.slots[0].id,
    },
  });
  const publishedAt = new Date(Math.floor(Date.now() / 1000) * 1000 - day);
  const keeper = await db.telegramManagedPost.create({
    data: {
      ...common,
      status: 'PUBLISHED',
      telegramRemoteStatus: 'PUBLISHED',
      telegramIdVerificationStatus: 'VERIFIED',
      telegramMessageIds: ['907'],
      publishedAt,
    },
  });
  const unrelated = await db.telegramManagedPost.create({
    data: {
      ...common,
      text: 'Another announcement',
      title: 'Another',
      status: 'SCHEDULED',
      telegramRemoteStatus: 'SCHEDULED',
      telegramScheduledMessageIds: ['102'],
      scheduledAt: new Date(neighbour.scheduledAt),
    },
  });
  const live = {
    id: '907',
    date: publishedAt.toISOString(),
    text: 'Fixture caption',
    html: '<b>Fixture</b> <a href="https://example.test/offer">caption</a>',
    hasMedia: true,
    mediaKind: 'MessageMediaPhoto',
    groupedId: null,
    hasReplyMarkup: false,
    cancellationIdentity: 'published-exact-photo',
    captionIdentity,
  };
  const upload = await photo({ quality: 95 });
  storedPhoto.mockResolvedValue({ buffer: upload } as never);
  const telegram = {
    live,
    // Telegram never returns the uploaded bytes, only its own encoding.
    photos: [{ messageId: '907', buffer: await photo({ quality: 87 }) }],
    queue: [{ id: '102', text: 'Another announcement' }] as object[],
    search: { complete: true, messages: [live] },
    history: {
      recentPublishedComplete: true,
      scheduledLookupComplete: true,
      scheduled: [] as object[],
      recentPublished: [live, { ...live, id: '906', text: 'Unrelated' }],
    },
  };
  // Reads only. Any send or delete reaches an undefined method on this Proxy
  // target, is recorded and fails.
  // The history read hands back the queue of the same resolved channel.
  const readQueue = jest.fn(async () => telegram.queue);
  const reads = {
    readQueue,
    getManagedPostMessages: jest.fn(async () => ({
      ...telegram.history,
      scheduledQueue: await readQueue(),
    })),
    getPublishedIdentity: jest.fn(async () => telegram.live),
    searchPublishedMessages: jest.fn(
      async (_: { query: string }) => telegram.search,
    ),
    downloadChannelMessagesMedia: jest.fn(async () => telegram.photos),
  };
  const otherCalls: string[] = [];
  const mtproto = new Proxy(reads, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      return () => {
        otherCalls.push(String(key));
        throw new Error(`Unexpected Telegram call: ${String(key)}`);
      };
    },
  });
  const approvals = new Set<string>();
  const access = {
    connectedAccount: async () => ({ telegramUserId: '41' }),
    mtprotoChannelReference: () => ({ telegramChatId: '512' }),
    accountCredentials: () => ({}),
  };
  const service = new TelegramMissingNativeDuplicateService(
    db as never,
    { requireWorkspaceRole: async () => ({ workspaceId }) } as never,
    access as never,
    mtproto as never,
    new TelegramManagedPostPresentationService(
      new TelegramManagedPostIdentityService(db as never),
    ),
    approvals,
  );
  const preview = () =>
    service.preview(user.id, channel.id, stale.id, keeper.id);
  const approve = async () => {
    const reviewed = await preview();
    approvals.add(reviewed.approvalDigest);
    return {
      publishedPostId: keeper.id,
      expectedRevision: reviewed.expectedRevision,
      approvedFingerprint: reviewed.approvedFingerprint,
    };
  };
  const retire = (input: Awaited<ReturnType<typeof approve>>) =>
    service.retire(user.id, channel.id, stale.id, input);
  const row = (id: string) =>
    db.telegramManagedPost.findUniqueOrThrow({ where: { id } });
  const journal = () =>
    db.telegramManagedPostLegacyWithdrawal.findUnique({
      where: { postId: stale.id },
    });
  const importQueue = async (
    queue: object[],
    downloadChannelMessagesMedia = async (): Promise<object[]> => [],
  ) => {
    const group = await db.postGroup.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        title: 'Imported',
        createdByMemberId: member.id,
      },
    });
    return new TelegramRemoteScheduledPostImportService(
      db as never,
      {
        getScheduledHistory: async () => queue,
        downloadChannelMessagesMedia,
      } as never,
      { info: jest.fn() } as never,
      { ensurePostGroupSystemColumnsAvailable: jest.fn() } as never,
      access as never,
      { sameImageUrls: () => true } as never,
      {
        ensureTelegramImportedSystemGroup: async () => group,
        normalizePostGroupNumbering: jest.fn(),
      } as never,
      { persistImmutableImages: async () => ({ urls: [] }) } as never,
    ).syncRemoteScheduledManagedPosts({
      workspaceId,
      channelId: channel.id,
      channel: { telegramChatId: '512', username: null },
      assignedMemberId: member.id,
      account: { id: 'alternate', telegramUserId: '42' } as never,
    });
  };
  const untouched = async () => {
    expect(await row(keeper.id)).toEqual(keeper);
    expect(await row(unrelated.id)).toEqual(unrelated);
    expect(otherCalls).toEqual([]);
  };
  return {
    user,
    member,
    workspaceId,
    channel,
    stale,
    keeper,
    common,
    target,
    neighbour,
    occurrences,
    telegram,
    reads,
    preview,
    approve,
    retire,
    row,
    journal,
    importQueue,
    untouched,
  };
}
