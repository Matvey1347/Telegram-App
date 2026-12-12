import { telegramHtmlToManagedMarkup } from '@api/telegram/shared/markup/telegram-markup';
import {
  type ManagedPostIdentityMessage,
  TelegramManagedPostIdentityService,
} from './telegram-managed-post-identity.service';

const HOUR = 60 * 60_000;

function lastWrite(updateMany: jest.Mock) {
  const [args] = updateMany.mock.calls.at(-1) as [
    { data: Record<string, unknown> },
  ];
  return args.data;
}

function message(
  id: number,
  text: string,
  at: Date,
  hasMedia = false,
): ManagedPostIdentityMessage {
  return {
    id: String(id),
    text,
    date: at.toISOString(),
    hasMedia,
    groupedId: null,
  };
}

/** Overdue SCHEDULED posts must be promoted once Telegram really published them. */
describe('overdue scheduled post identity', () => {
  const service = new TelegramManagedPostIdentityService();
  const day = new Date('2026-10-05T00:00:00.000Z').getTime();
  const slots = [7, 10, 15, 18].map(
    (hour) => new Date(day + hour * HOUR + 10 * 60_000),
  );

  describe('recurring caption shared by every post of the day', () => {
    const caption = 'Daily cards 💕';
    const published = slots.map((slot, index) =>
      message(
        900 + index,
        caption,
        new Date(slot.getTime() + 20_000 + index * 9_000),
        true,
      ),
    );
    const candidate = (scheduledAt: Date) => ({
      text: `[Daily cards](https://t.me/+invite) 💕`,
      imageCount: 1,
      publishMode: 'MEDIA_WITH_CAPTION',
      scheduledAt,
      origin: 'SYSTEM' as const,
    });

    it.each(slots.map((slot, index) => [slot, published[index].id] as const))(
      'identifies the post scheduled at %s by the publication at its own slot',
      (slot, messageId) => {
        expect(
          service.findPublishedIdentity(candidate(slot), published),
        ).toMatchObject({ messageIds: [messageId] });
      },
    );

    it('keeps a post missing when only its neighbours were published', () => {
      expect(
        service.findPublishedIdentity(candidate(slots[1]), [
          published[0],
          published[2],
        ]),
      ).toBeNull();
    });

    it('stays ambiguous when two identical publications share the slot', () => {
      const twin = message(
        990,
        caption,
        new Date(slots[2].getTime() + 90_000),
        true,
      );
      expect(
        service.findPublishedIdentity(candidate(slots[2]), [
          ...published,
          twin,
        ]),
      ).toBeNull();
    });

    it('accepts a publication just inside the slot tolerance only', () => {
      const other = message(
        700,
        caption,
        new Date(slots[0].getTime() - 3 * HOUR),
        true,
      );
      const at = (offsetMs: number) => [
        other,
        message(701, caption, new Date(slots[0].getTime() + offsetMs), true),
      ];
      expect(
        service.findPublishedIdentity(candidate(slots[0]), at(5 * 60_000)),
      ).toMatchObject({ messageIds: ['701'] });
      expect(
        service.findPublishedIdentity(candidate(slots[0]), at(5 * 60_000 + 1)),
      ).toBeNull();
    });
  });

  describe('post imported from Telegram HTML with an apostrophe', () => {
    const remoteHtml =
      '<strong>It&#x27;s time</strong>\n\n<tg-emoji emoji-id="5397948054760334540">▶️</tg-emoji> Don&#x27;t wait &amp; say &quot;go&quot;';
    const visible = 'It\'s time\n\n▶️ Don\'t wait & say "go"';
    const legacyStoredText =
      '**It&#x27;s time**\n\n![▶️](tg://emoji?id=5397948054760334540) Don&#x27;t wait & say "go"';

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
            scheduledAt: slots[3],
            origin: 'TELEGRAM',
          },
          [message(1201, visible, new Date(slots[3].getTime() + 28_000), true)],
        ),
      ).toMatchObject({ messageIds: ['1201'] });
    });

    function reconcileOverdue(recentPublished: ManagedPostIdentityMessage[]) {
      const scheduledAt = new Date(Date.now() - 2 * HOUR);
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const identity = new TelegramManagedPostIdentityService({
        telegramManagedPost: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'overdue-import',
              workspaceId: 'workspace',
              telegramChannelId: 'channel',
              status: 'SCHEDULED',
              origin: 'TELEGRAM',
              remoteImportKey: 'message:41',
              text: legacyStoredText,
              imageUrls: [],
              mediaItems: [],
              publishMode: null,
              scheduledAt,
              publishedAt: null,
              deleteAfterHours: null,
              telegramScheduledMessageIds: ['41'],
              telegramMessageIds: [],
              telegramMessageUrls: [],
              telegramLinkSource: 'AUTO',
              telegramIdVerificationStatus: 'MISSING',
              telegramIdLastCheckedAt: new Date(Date.now() - 31 * 60_000),
              telegramChannel: { telegramChatId: '-1002183526325' },
            },
          ]),
          updateMany,
        },
      } as never);
      const publishedAt = new Date(scheduledAt.getTime() + 28_000);
      return {
        updateMany,
        publishedAt,
        run: identity.reconcile({
          workspaceId: 'workspace',
          loadRemote: jest.fn().mockResolvedValue({
            published: [],
            recentPublished: recentPublished.map((item) => ({
              ...item,
              date: publishedAt.toISOString(),
            })),
          }),
          repairDependants: jest.fn().mockResolvedValue(undefined),
        }),
      };
    }

    it('promotes the overdue post to PUBLISHED with the real message', async () => {
      const { run, updateMany, publishedAt } = reconcileOverdue([
        message(1201, visible, new Date(), true),
      ]);
      await expect(run).resolves.toMatchObject({ verified: 1, missing: 0 });
      expect(lastWrite(updateMany)).toMatchObject({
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
      const { run, updateMany } = reconcileOverdue([
        message(1202, 'Another post entirely', new Date(), true),
      ]);
      await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
      expect(lastWrite(updateMany)).toEqual({
        telegramIdLastCheckedAt: expect.any(Date) as Date,
        telegramIdVerificationStatus: 'MISSING',
      });
    });
  });
});
