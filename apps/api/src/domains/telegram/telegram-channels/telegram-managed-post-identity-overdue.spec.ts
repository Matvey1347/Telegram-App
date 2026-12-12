import { telegramHtmlToManagedMarkup } from '@api/telegram/shared/markup/telegram-markup';
import {
  type ManagedPostIdentityMessage,
  TelegramManagedPostIdentityService,
} from './telegram-managed-post-identity.service';

const HOUR = 60 * 60_000;

function message(
  id: number,
  text: string,
  at: Date | null,
  hasMedia = false,
): ManagedPostIdentityMessage {
  return {
    id: String(id),
    text,
    date: at ? at.toISOString() : null,
    hasMedia,
    groupedId: null,
  };
}

/** Runs one automatic reconciliation pass over a single overdue post. */
function reconcileOverdue(params: {
  post: Record<string, unknown>;
  recentPublished: ManagedPostIdentityMessage[];
  /** Message IDs that already identify another post of the channel. */
  heldIds?: string[];
  /** Another post scheduled inside the release window of the slot message. */
  rival?: { id: string } | null;
}) {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findFirst = jest.fn().mockResolvedValue(params.rival ?? null);
  const identity = new TelegramManagedPostIdentityService({
    telegramManagedPost: {
      findMany: jest.fn().mockImplementation((args: { where: object }) =>
        'telegramMessageIds' in args.where
          ? Promise.resolve(
              (params.heldIds ?? []).map((id) => ({
                telegramMessageIds: [id],
              })),
            )
          : Promise.resolve([
              {
                id: 'overdue-post',
                workspaceId: 'workspace',
                telegramChannelId: 'channel',
                status: 'SCHEDULED',
                origin: 'SYSTEM',
                imageUrls: [],
                mediaItems: [],
                publishMode: null,
                publishedAt: null,
                deleteAfterHours: null,
                telegramScheduledMessageIds: ['41'],
                telegramMessageIds: [],
                telegramMessageUrls: [],
                telegramLinkSource: 'AUTO',
                telegramIdVerificationStatus: 'MISSING',
                telegramIdLastCheckedAt: new Date(Date.now() - 31 * 60_000),
                telegramChannel: { telegramChatId: '-1000000000001' },
                ...params.post,
              },
            ]),
      ),
      findFirst,
      updateMany,
    },
  } as never);
  const run = identity.reconcile({
    workspaceId: 'workspace',
    loadRemote: jest.fn().mockResolvedValue({
      published: [],
      recentPublished: params.recentPublished,
    }),
    repairDependants: jest.fn().mockResolvedValue(undefined),
  });
  const lastWrite = () =>
    (updateMany.mock.calls.at(-1) as [{ data: Record<string, unknown> }])[0]
      .data;
  return { run, findFirst, lastWrite };
}

const stillMissing = {
  telegramIdLastCheckedAt: expect.any(Date) as Date,
  telegramIdVerificationStatus: 'MISSING',
};

/** Overdue SCHEDULED posts must be promoted once Telegram really published them. */
describe('overdue scheduled post identity', () => {
  const service = new TelegramManagedPostIdentityService();

  describe('recurring caption shared by every post of the day', () => {
    const day = new Date('2026-10-05T00:00:00.000Z').getTime();
    const slots = [7, 10, 15, 18].map(
      (hour) => new Date(day + hour * HOUR + 10 * 60_000),
    );
    const caption = 'Daily cards 💕';
    const published = slots.map((slot, index) =>
      message(
        900 + index,
        caption,
        new Date(slot.getTime() + 20_000 + index * 9_000),
        true,
      ),
    );
    const candidate = (scheduledAt: Date | null) => ({
      text: `[Daily cards](https://t.me/+invite) 💕`,
      imageCount: 1,
      publishMode: 'MEDIA_WITH_CAPTION',
      scheduledAt,
      origin: 'SYSTEM' as const,
    });
    const after = (slot: Date, ms: number) => new Date(slot.getTime() + ms);

    it.each(slots.map((slot, index) => [slot, published[index].id] as const))(
      'confirms the post scheduled at %s by the publication at its own slot',
      (slot, messageId) => {
        expect(
          service.findPublishedIdentity(candidate(slot), published, true),
        ).toMatchObject({ messageIds: [messageId] });
      },
    );

    it('stays ambiguous for callers that did not ask for the slot rule', () => {
      expect(
        service.findPublishedIdentity(candidate(slots[1]), published),
      ).toBeNull();
    });

    it('keeps a post missing when only its neighbours were published', () => {
      expect(
        service.findPublishedIdentity(
          candidate(slots[1]),
          [published[0], published[2]],
          true,
        ),
      ).toBeNull();
    });

    it('does not give a lost post the message of a neighbour scheduled minutes earlier', () => {
      const earlier = message(801, caption, after(slots[1], -3 * 60_000), true);
      expect(
        service.findPublishedIdentity(
          candidate(slots[1]),
          [earlier, published[2]],
          true,
        ),
      ).toBeNull();
    });

    it.each([
      [-1_001, null],
      [-1_000, '701'],
      [90_000, '701'],
      [90_001, null],
    ])(
      'applies the slot window at %i ms from the slot',
      (offsetMs, expected) => {
        const found = service.findPublishedIdentity(
          candidate(slots[0]),
          [
            message(700, caption, after(slots[0], 3 * HOUR), true),
            message(701, caption, after(slots[0], offsetMs), true),
          ],
          true,
        );
        expect(found?.messageIds ?? null).toEqual(expected ? [expected] : null);
      },
    );

    it('stays ambiguous when two identical publications share the slot', () => {
      const twin = message(990, caption, after(slots[2], 80_000), true);
      expect(
        service.findPublishedIdentity(
          candidate(slots[2]),
          [...published, twin],
          true,
        ),
      ).toBeNull();
    });

    it('never picks by slot without a slot or a publication date', () => {
      expect(
        service.findPublishedIdentity(candidate(null), published, true),
      ).toBeNull();
      expect(
        service.findPublishedIdentity(
          candidate(slots[0]),
          [message(702, caption, null, true), published[0]],
          true,
        ),
      ).toMatchObject({ messageIds: [published[0].id] });
    });

    const overduePost = {
      text: candidate(null).text,
      imageUrls: ['https://example.test/card.jpg'],
      publishMode: 'MEDIA_WITH_CAPTION',
      scheduleMode: 'TELEGRAM_NATIVE',
      scheduledAt: slots[1],
    };

    it('promotes the overdue post to PUBLISHED with the message of its slot', async () => {
      const { run, findFirst, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: published,
      });
      await expect(run).resolves.toMatchObject({ verified: 1, missing: 0 });
      expect(lastWrite()).toMatchObject({
        status: 'PUBLISHED',
        telegramMessageIds: [published[1].id],
        publishedAt: new Date(published[1].date!),
      });
      const slotMs = new Date(published[1].date!).getTime();
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { not: 'overdue-post' },
            status: { not: 'DRAFT' },
            scheduledAt: {
              gte: new Date(slotMs - 90_000),
              lte: new Date(slotMs + 1_000),
            },
          }),
        }),
      );
    });

    it('keeps the post missing when its slot message already identifies another post', async () => {
      const { run, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: published,
        heldIds: [published[1].id],
      });
      await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
      expect(lastWrite()).toEqual(stillMissing);
    });

    it('keeps a lost post missing when a same-text post is scheduled 30 s after it', async () => {
      // A (lost) and B at +30 s share the text; only B's message exists and it
      // is not claimed yet, so A must not take it (deleteAt would remove it).
      const messageOfB = message(
        950,
        caption,
        after(slots[1], 30_000 + 20_000),
        true,
      );
      const { run, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: [published[0], messageOfB],
        rival: { id: 'post-b' },
      });
      await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
      expect(lastWrite()).toEqual(stillMissing);
    });

    it('is not kept ambiguous by a message another post already holds', () => {
      const heldByB = message(951, caption, after(slots[1], 60_000), true);
      const own = message(952, caption, after(slots[1], 20_000), true);
      const candidateAtSlot = candidate(slots[1]);
      expect(
        service.findPublishedIdentity(candidateAtSlot, [own, heldByB], true),
      ).toBeNull();
      expect(
        service.findPublishedIdentity(
          candidateAtSlot,
          [own, heldByB],
          true,
          new Set([heldByB.id]),
        ),
      ).toMatchObject({ messageIds: [own.id] });
    });
  });

  describe('post imported from Telegram HTML with an apostrophe', () => {
    const emoji = '1000000000000000001';
    const remoteHtml = `<strong>It&#x27;s time</strong>\n\n<tg-emoji emoji-id="${emoji}">▶️</tg-emoji> Don&#x27;t wait &amp; say &quot;go&quot;`;
    const visible = 'It\'s time\n\n▶️ Don\'t wait & say "go"';
    const legacyStoredText = `**It&#x27;s time**\n\n![▶️](tg://emoji?id=${emoji}) Don&#x27;t wait & say "go"`;
    const scheduledAt = new Date(Date.now() - 2 * HOUR);
    const publishedAt = new Date(scheduledAt.getTime() + 28_000);
    const importedPost = {
      origin: 'TELEGRAM',
      remoteImportKey: 'message:41',
      text: legacyStoredText,
      scheduledAt,
    };

    it('imports the apostrophe as visible text', () => {
      const imported = telegramHtmlToManagedMarkup(remoteHtml);
      expect(imported).not.toContain('&#x27;');
      expect(imported).toContain('Don\'t wait & say "go"');
      expect(telegramHtmlToManagedMarkup('a &amp;#x27; b &#39; c')).toBe(
        "a &#x27; b ' c",
      );
    });

    it.each([
      ['freshly imported', telegramHtmlToManagedMarkup(remoteHtml)],
      ['stored before the importer fix', legacyStoredText],
    ])('matches the published message for a %s text', (_label, text) => {
      expect(
        service.findPublishedIdentity(
          {
            text,
            imageCount: 0,
            publishMode: null,
            scheduledAt,
            origin: 'TELEGRAM',
          },
          [message(1201, visible, publishedAt, true)],
        ),
      ).toMatchObject({ messageIds: ['1201'] });
    });

    it('promotes the overdue post to PUBLISHED with the real message', async () => {
      const { run, lastWrite } = reconcileOverdue({
        post: importedPost,
        recentPublished: [message(1201, visible, publishedAt, true)],
      });
      await expect(run).resolves.toMatchObject({ verified: 1, missing: 0 });
      expect(lastWrite()).toMatchObject({
        status: 'PUBLISHED',
        telegramRemoteStatus: 'PUBLISHED',
        telegramIdVerificationStatus: 'VERIFIED',
        telegramMessageIds: ['1201'],
        telegramScheduledMessageIds: [],
        scheduledAt: null,
        publishedAt,
      });
    });

    it('keeps the post SCHEDULED and missing when nothing was published', async () => {
      const { run, lastWrite } = reconcileOverdue({
        post: importedPost,
        recentPublished: [message(1202, 'Another post', publishedAt, true)],
      });
      await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
      expect(lastWrite()).toEqual(stillMissing);
    });
  });
});
