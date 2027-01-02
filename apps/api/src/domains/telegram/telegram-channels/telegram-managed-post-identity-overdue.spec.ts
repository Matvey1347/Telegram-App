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

type PeerRow = {
  id: string;
  text: string | null;
  status: string;
  scheduledAt: Date | null;
  telegramMessageIds: string[];
  telegramRemoteStatus?: string;
  lastTelegramSyncedAt?: Date | null;
};

type PeerFilter = {
  telegramMessageIds?: { hasSome: string[] };
  status?: { not: string };
  scheduledAt?: { gte: Date; lte: Date };
};
type PeerLookupQueryArguments = {
  where: { OR: PeerFilter[] };
  select?: object;
};

/** Evaluates the peer query of `loadChannelPeers` against in-memory rows. */
function queryPeers(rows: PeerRow[], where: { OR: PeerFilter[] }): PeerRow[] {
  const matches = (row: PeerRow, clause: PeerFilter): boolean => {
    const ids = clause.telegramMessageIds?.hasSome;
    if (ids && !ids.some((id) => row.telegramMessageIds.includes(id)))
      return false;
    if (clause.status?.not === row.status) return false;
    if (clause.scheduledAt) {
      const at = row.scheduledAt?.getTime();
      if (at === undefined) return false;
      if (
        at < clause.scheduledAt.gte.getTime() ||
        at > clause.scheduledAt.lte.getTime()
      )
        return false;
    }
    return true;
  };
  return rows.filter((row) => where.OR.some((clause) => matches(row, clause)));
}

/** Runs one automatic reconciliation pass over a single overdue post. */
function reconcileOverdue(params: {
  post: Record<string, unknown>;
  recentPublished: ManagedPostIdentityMessage[];
  explicit?: boolean;
  evidence?: {
    scheduled: Array<{ id: string }>;
    scheduledLookupComplete: boolean;
    recentPublishedComplete: boolean;
    senderId: string;
  };
  /** Other posts of the channel, as stored. */
  peers?: PeerRow[];
  movedOrClaimed?: boolean;
  preserveUnresolved?: boolean;
  loadSenderQueue?: jest.Mock;
  loadRemote?: jest.Mock;
  /** The channel since the post was created; null when it cannot be read whole. */
  publishedSince?: ManagedPostIdentityMessage[] | null;
}) {
  const updateMany = jest.fn().mockImplementation(({ where, data }) =>
    Promise.resolve({
      count:
        params.movedOrClaimed &&
        data.status === 'PUBLISHED' &&
        where.status === 'SCHEDULED' &&
        where.scheduledAt &&
        where.deliveryClaimOwner === null &&
        where.scheduleIntentRevision === 7
          ? 0
          : 1,
    }),
  );
  const transaction = jest.fn();
  const findFirst = jest.fn(
    async ({ where }: { where: { telegramMessageIds?: unknown } }) =>
      where.telegramMessageIds ? null : { status: 'SCHEDULED' },
  );
  const peerQuery = jest.fn();
  const findMany = jest
    .fn()
    .mockImplementation((args: PeerLookupQueryArguments) => {
      if (args.select) {
        peerQuery(args);
        return Promise.resolve(queryPeers(params.peers ?? [], args.where));
      }
      return Promise.resolve([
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
          createdAt: new Date('2026-10-01T00:00:00.000Z'),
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
      ]);
    });
  const identity = new TelegramManagedPostIdentityService({
    telegramManagedPost: { findMany, updateMany, findFirst },
    $transaction: transaction,
  } as never);
  const run = identity.reconcile({
    workspaceId: 'workspace',
    explicit: params.explicit,
    preserveUnresolved: params.preserveUnresolved,
    loadRemote: (params.loadRemote ?? jest.fn()).mockResolvedValue({
      published: [],
      recentPublished: params.recentPublished,
      ...params.evidence,
    }),
    loadSenderQueue: params.loadSenderQueue,
    loadPublishedSince: jest
      .fn()
      .mockResolvedValue(
        params.publishedSince === undefined ? [] : params.publishedSince,
      ),
    repairDependants: jest.fn().mockResolvedValue(undefined),
  });
  const lastWrite = () =>
    (updateMany.mock.calls.at(-1) as [{ data: Record<string, unknown> }])[0]
      .data;
  return { run, peerQuery, lastWrite, transaction, updateMany, findFirst };
}

const peer = (id: string, extra: Partial<PeerRow> = {}): PeerRow => ({
  id,
  text: null,
  status: 'SCHEDULED',
  scheduledAt: null,
  telegramMessageIds: [],
  ...extra,
});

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

    it.each([
      ['complete original sender evidence', {}, 'FAILED'],
      ['incomplete history', { recentPublishedComplete: false }, undefined],
      [
        'incomplete queue lookup',
        { scheduledLookupComplete: false },
        undefined,
      ],
      ['different sender', { senderId: 'other' }, undefined],
      ['remaining schedule', { scheduled: [{ id: '41' }] }, undefined],
    ])(
      'finalizes a missed slot only with %s',
      async (_label, overrides, status) => {
        const { run, lastWrite } = reconcileOverdue({
          post: {
            ...overduePost,
            sourceType: 'MTPROTO',
            sourceId: 'sender',
          },
          recentPublished: [],
          evidence: {
            scheduled: [],
            scheduledLookupComplete: true,
            recentPublishedComplete: true,
            senderId: 'sender',
            ...overrides,
          },
        });
        await run;
        expect(lastWrite().status).toBe(status);
        if (status) {
          expect(lastWrite()).toMatchObject({
            lastError: 'NATIVE_SCHEDULE_MISSING',
            telegramRemoteStatus: 'MISSING',
          });
        }
      },
    );

    const queued = (id: string, text: string) =>
      Promise.resolve([{ id, text, hasMedia: true }]);

    // The channel is read by its best account; the post was scheduled by another.
    it.each([
      ['no longer has it', () => queued('7', 'Another post'), 'FAILED'],
      ['still has it', () => queued('41', 'Edited there'), undefined],
      ['has it under another ID', () => queued('52', caption), undefined],
      [
        'cannot be read',
        () => Promise.reject(new Error('not connected')),
        undefined,
      ],
    ])(
      'settles a post of another account only when that queue %s',
      async (_label, queue, status) => {
        const loadSenderQueue = jest.fn().mockImplementation(queue);
        const loadRemote = jest.fn();
        const { run, lastWrite } = reconcileOverdue({
          post: {
            ...overduePost,
            sourceType: 'MTPROTO',
            sourceId: 'sender',
          },
          recentPublished: [],
          evidence: {
            scheduled: [],
            scheduledLookupComplete: true,
            recentPublishedComplete: true,
            senderId: 'channel-owner',
          },
          loadSenderQueue,
          loadRemote,
        });
        await run;
        // The queue comes first: a post published between the two reads is
        // still in the history, so it can never look missing.
        expect(loadSenderQueue.mock.invocationCallOrder[0]).toBeLessThan(
          loadRemote.mock.invocationCallOrder[0],
        );
        expect(loadSenderQueue).toHaveBeenCalledWith(
          expect.objectContaining({ telegramChatId: '-1000000000001' }),
          'sender',
        );
        expect(lastWrite().status).toBe(status);
      },
    );

    // Moved from 10:10 to the evening or the day before in Telegram itself.
    const moved = message(955, caption, after(slots[1], 8 * HOUR), true);
    it.each([
      ['went out far from its slot', [moved], [], undefined],
      ['cannot be ruled out in a partial history', null, [], undefined],
      [
        'was not that message, which is another post',
        [moved],
        [peer('neighbour', { telegramMessageIds: ['955'] })],
        'FAILED',
      ],
    ])(
      'reads the channel since the creation: the post %s',
      async (_label, publishedSince, peers, status) => {
        const { run, lastWrite } = reconcileOverdue({
          post: { ...overduePost, sourceType: 'MTPROTO', sourceId: 'sender' },
          recentPublished: [],
          evidence: {
            scheduled: [],
            scheduledLookupComplete: true,
            recentPublishedComplete: true,
            senderId: 'sender',
          },
          publishedSince,
          peers,
        });
        await run;
        expect(lastWrite().status).toBe(status);
      },
    );

    it('promotes the overdue post to PUBLISHED with the message of its slot', async () => {
      const { run, peerQuery, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: published,
      });
      await expect(run).resolves.toMatchObject({ verified: 1, missing: 0 });
      expect(lastWrite()).toMatchObject({
        status: 'PUBLISHED',
        telegramMessageIds: [published[1].id],
        publishedAt: new Date(published[1].date!),
      });
      expect(peerQuery).toHaveBeenCalledTimes(1);
    });

    it('does not publish a stale match if the schedule moved or another operation claimed it', async () => {
      const { run, findFirst } = reconcileOverdue({
        post: { ...overduePost, scheduleIntentRevision: 7 },
        recentPublished: [published[1]],
        movedOrClaimed: true,
      });
      await expect(run).resolves.toMatchObject({ verified: 0, skipped: 1 });
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'overdue-post' },
        }),
      );
    });

    it('does not modify an ambiguous post when reconciliation is requested for deletion', async () => {
      const { run, updateMany } = reconcileOverdue({
        post: overduePost,
        explicit: true,
        preserveUnresolved: true,
        recentPublished: [published[1]],
        peers: [
          peer('uncertain-twin', {
            text: overduePost.text,
            scheduledAt: slots[1],
          }),
        ],
      });
      await expect(run).resolves.toMatchObject({ verified: 0, skipped: 1 });
      expect(updateMany).not.toHaveBeenCalled();
    });

    it('confirms a publication when its same-slot twin was cancelled before the deadline', async () => {
      const { run, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: [published[1]],
        peers: [
          peer('cancelled-twin', {
            status: 'PUBLISHED',
            text: overduePost.text,
            scheduledAt: slots[1],
            telegramRemoteStatus: 'AUTO_DELETED',
            lastTelegramSyncedAt: new Date(slots[1].getTime() - 60_000),
          }),
        ],
      });
      await expect(run).resolves.toMatchObject({ verified: 1 });
      expect(lastWrite()).toMatchObject({
        status: 'PUBLISHED',
        telegramMessageIds: [published[1].id],
      });
    });

    it.each([null, new Date(slots[1].getTime() + 1_000)])(
      'keeps the identity unresolved if cancellation time %s does not prove a pre-deadline cancellation',
      async (lastTelegramSyncedAt) => {
        const { run, lastWrite } = reconcileOverdue({
          post: overduePost,
          recentPublished: [published[1]],
          peers: [
            peer('uncertain-twin', {
              status: 'PUBLISHED',
              text: overduePost.text,
              scheduledAt: slots[1],
              telegramRemoteStatus: 'AUTO_DELETED',
              lastTelegramSyncedAt,
            }),
          ],
        });
        await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
        expect(lastWrite()).toEqual(stillMissing);
      },
    );

    it('keeps the post missing when its slot message already identifies another post', async () => {
      const { run, lastWrite } = reconcileOverdue({
        post: overduePost,
        recentPublished: [published[0], published[1]],
        peers: [peer('neighbour', { telegramMessageIds: [published[1].id] })],
      });
      await expect(run).resolves.toMatchObject({ verified: 0, missing: 1 });
      expect(lastWrite()).toEqual(stillMissing);
    });

    it('never records the placeholder as a published message', () => {
      const zero = message(0, caption, slots[1], true);
      expect(
        service.findPublishedIdentity(candidate(slots[1]), [zero], true),
      ).toBeNull();
    });

    describe('lost post A with a same-text post B scheduled after it', () => {
      const messageOfB = message(950, caption, after(slots[1], 50_000), true);
      const run = (peers: PeerRow[]) =>
        reconcileOverdue({
          post: { ...overduePost, deleteAfterHours: 6 },
          recentPublished: [published[0], messageOfB],
          peers,
        });
      const bText = candidate(null).text;
      const rivalAt = (offsetMs: number, extra: Partial<PeerRow> = {}) =>
        peer('post-b', {
          text: bText,
          scheduledAt: after(new Date(messageOfB.date!), offsetMs),
          ...extra,
        });

      it('keeps A missing in one pass when B at +30 s is not reconciled yet', async () => {
        const { run: pass, lastWrite } = run([rivalAt(-20_000)]);
        await expect(pass).resolves.toMatchObject({ verified: 0, missing: 1 });
        expect(lastWrite()).toEqual(stillMissing);
      });

      it.each([{ ids: [] }, { ids: [messageOfB.id] }, { ids: ['0'] }])(
        'keeps A missing when the sole message may belong to B with IDs $ids',
        async ({ ids }) => {
          const { run: pass, lastWrite } = reconcileOverdue({
            post: overduePost,
            recentPublished: [messageOfB],
            peers: [rivalAt(-20_000, { telegramMessageIds: ids })],
          });
          await expect(pass).resolves.toMatchObject({
            verified: 0,
            missing: 1,
          });
          expect(lastWrite()).toEqual(stillMissing);
        },
      );

      it.each([{ ids: [] }, { ids: [messageOfB.id] }])(
        'keeps a missing import during explicit verification with peer IDs $ids',
        async ({ ids }) => {
          const { run: pass, transaction } = reconcileOverdue({
            explicit: true,
            post: {
              ...overduePost,
              origin: 'TELEGRAM',
              remoteImportKey: 'message:42',
            },
            recentPublished: [messageOfB],
            peers: [rivalAt(-20_000, { telegramMessageIds: ids })],
          });
          await expect(pass).resolves.toMatchObject({
            verified: 0,
            missing: 1,
          });
          expect(transaction).not.toHaveBeenCalled();
        },
      );

      it.each([
        [-90_000, true],
        [-90_001, false],
        [1_000, true],
        [1_001, false],
      ])(
        'applies the rival window at %i ms from the message (blocks: %s)',
        async (offset, blocks) => {
          const { run: pass } = run([rivalAt(offset)]);
          await expect(pass).resolves.toMatchObject(
            blocks ? { verified: 0, missing: 1 } : { verified: 1, missing: 0 },
          );
        },
      );

      it.each(['FAILED', 'PUBLISHED'])(
        'checks the slot of an unlinked %s post',
        async (status) => {
          const { run: pass } = run([rivalAt(-20_000, { status })]);
          await expect(pass).resolves.toMatchObject({
            verified: 0,
            missing: 1,
          });
        },
      );

      it.each([
        ['another text', { text: 'A completely different post' }],
        [
          'a post that already holds its own message',
          { telegramMessageIds: ['777'] },
        ],
      ])(
        'rejects a slot match when the release window overlaps %s',
        async (_label, extra) => {
          const { run: pass } = run([rivalAt(-20_000, extra)]);
          await expect(pass).resolves.toMatchObject({
            verified: 0,
            missing: 1,
          });
        },
      );

      it.each([
        ['a draft', { status: 'DRAFT' }],
        ['a post without a slot', { scheduledAt: null }],
      ])('is not blocked by %s', async (_label, extra) => {
        const { run: pass } = run([
          rivalAt(-20_000, extra as Partial<PeerRow>),
        ]);
        await expect(pass).resolves.toMatchObject({ verified: 1, missing: 0 });
      });

      it('is not blocked by itself', async () => {
        const { run: pass } = run([rivalAt(-20_000, { id: 'overdue-post' })]);
        await expect(pass).resolves.toMatchObject({ verified: 1, missing: 0 });
      });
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
