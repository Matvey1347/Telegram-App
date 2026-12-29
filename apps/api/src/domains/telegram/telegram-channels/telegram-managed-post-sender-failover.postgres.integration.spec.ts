import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  AmbiguousManagedPostSendError,
  TelegramManagedPostSendJournalService,
  DeferredManagedPostSendError,
  managedPostSendPayloadHash,
  type ManagedPostSendInput,
} from './telegram-managed-post-send-journal.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';

// Explicit opt-in only: a throwaway localhost database, never deployment config.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Sender failover in the send journal (real PostgreSQL)', () => {
  let db: PrismaClient;
  let journal: TelegramManagedPostSendJournalService;
  let workspaceId: string;
  let userId: string;
  let channelId: string;
  let postId: string;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error(
        'Publication PostgreSQL tests require a localhost database',
      );
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
    journal = new TelegramManagedPostSendJournalService(db as never);
  });

  beforeEach(async () => {
    const id = randomUUID();
    userId = (
      await db.user.create({
        data: {
          email: `failover-${id}@example.invalid`,
          name: 'Failover fixture',
          passwordHash: 'unusable-test-fixture',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({ data: { name: `Failover fixture ${id}` } })
    ).id;
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId, role: 'admin' },
    });
    channelId = (
      await db.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Isolated test channel',
          autoSyncEnabled: false,
          assignedMemberId: member.id,
        },
      })
    ).id;
    postId = (
      await db.telegramManagedPost.create({
        data: {
          workspaceId,
          telegramChannelId: channelId,
          assignedMemberId: member.id,
          title: 'Failover fixture',
          text: 'Integration fixture only',
          status: 'PUBLISHING',
          scheduleMode: 'LOCAL',
          scheduledAt: new Date(Date.now() - 1000),
          deliveryClaimOwner: 'owner',
          deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
        },
      })
    ).id;
  });

  afterEach(async () => {
    if (postId)
      await db.telegramManagedPost.deleteMany({
        where: { id: postId, workspaceId },
      });
    if (workspaceId)
      await db.workspace.deleteMany({ where: { id: workspaceId } });
    if (userId) await db.user.deleteMany({ where: { id: userId } });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const input = (ordinal: number, sourceId: string): ManagedPostSendInput => ({
    postId,
    workspaceId,
    channelId,
    sourceType: 'BOT',
    sourceId,
    ordinal,
    payloadHash: managedPostSendPayloadHash({ ordinal, text: 'fixture' }),
  });
  const claimed = <T>(call: () => Promise<T>) =>
    managedPostDeliveryContext.run(
      { postId, owner: 'owner', signal: new AbortController().signal },
      call,
    );
  const operations = () =>
    db.telegramManagedPostSendOperation.findMany({
      where: { postId },
      orderBy: { ordinal: 'asc' },
    });
  async function refuseWith(ordinal: number, sourceId: string) {
    const attempt = await journal.begin(input(ordinal, sourceId));
    await journal.rejected(attempt.key, {
      errorCode: 401,
      message: 'Unauthorized',
    });
  }

  it('hands a refused operation to the next sender and starts it under the claim', async () => {
    await refuseWith(0, 'primary-bot');

    const attempt = await claimed(() => journal.begin(input(0, 'reserve-bot')));

    expect(attempt.acknowledged).toBe(false);
    expect(await operations()).toMatchObject([
      { sourceId: 'reserve-bot', status: 'STARTED', attemptCount: 2 },
    ]);
  });

  it('dispatches through the reserve after the primary refusal was recorded as FAILED', async () => {
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        status: 'SCHEDULED',
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
      },
    });
    const publication = {
      publishManagedPost: jest.fn(async () => {
        const refused = managedPostDeliveryContext.getStore()?.refusedSenders;
        const primary = !refused?.has('BOT:primary-bot');
        const attempt = await journal.begin(
          input(0, primary ? 'primary-bot' : 'reserve-bot'),
        );
        if (primary) {
          const error = {
            errorCode: 400,
            message:
              'Bad Request: need administrator rights in the channel chat',
          };
          await journal.rejected(attempt.key, error);
          await db.telegramManagedPost.update({
            where: { id: postId },
            data: { status: 'FAILED', lastError: error.message },
          });
          throw new Error(error.message);
        }
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: { status: 'PUBLISHED', lastError: null },
        });
      }),
    };
    const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
      db as never,
      publication as never,
      journal,
      {} as never,
    );

    await dispatcher.dispatch({
      id: postId,
      workspaceId,
      telegramChannelId: channelId,
    });
    const row = () =>
      db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
    // The claim is released last, whatever the outcome was.
    for (let i = 0; i < 100 && (await row()).deliveryClaimOwner; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));

    expect(await row()).toMatchObject({
      status: 'PUBLISHED',
      deliveryAttemptCount: 1,
    });
    expect(publication.publishManagedPost).toHaveBeenCalledTimes(2);
    expect(await operations()).toMatchObject([
      { sourceId: 'reserve-bot', status: 'STARTED', attemptCount: 2 },
    ]);
  });

  it.each([
    { errorCode: 429, retryAfterSeconds: 600 },
    { errorCode: 400, message: 'MEDIA_INVALID' },
    { errorCode: 408, notSent: true },
  ])(
    'lets the bot take a post the Premium account could not send: %j',
    async (error) => {
      const signal = new AbortController().signal;
      await managedPostDeliveryContext.run(
        {
          postId,
          owner: 'owner',
          signal,
          premiumFirst: true,
          premiumSender: 'MTPROTO:premium',
        },
        async () => {
          const attempt = await journal.begin({
            ...input(0, 'premium'),
            sourceType: 'MTPROTO',
            payloadHash: managedPostSendPayloadHash({ html: 'premium' }),
          });
          await journal.rejected(attempt.key, error);
        },
      );
      expect(
        await journal.summarise(postId, workspaceId, channelId),
      ).toMatchObject({ state: 'BLOCKED', senderRefused: true });

      const attempt = await claimed(() => journal.begin(input(0, 'bot')));

      expect(attempt.acknowledged).toBe(false);
      expect(await operations()).toMatchObject([
        { sourceType: 'BOT', sourceId: 'bot', status: 'STARTED' },
      ]);
    },
  );

  it('keeps a refused operation on its sender when no claim is held', async () => {
    await refuseWith(0, 'primary-bot');

    await expect(journal.begin(input(0, 'reserve-bot'))).rejects.toThrow();

    expect(await operations()).toMatchObject([
      { sourceId: 'primary-bot', status: 'SENDER_REFUSED' },
    ]);
  });

  it.each(['STARTED', 'UNKNOWN', 'BLOCKED'])(
    'never hands a %s operation to another sender',
    async (status) => {
      await journal.begin(input(0, 'primary-bot'));
      await db.telegramManagedPostSendOperation.updateMany({
        where: { postId },
        data: { status },
      });

      await expect(
        claimed(() => journal.begin(input(0, 'reserve-bot'))),
      ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);

      expect(await operations()).toMatchObject([
        { sourceId: 'primary-bot', status },
      ]);
    },
  );

  it('does not repeat an acknowledged part and sends the rest through the reserve', async () => {
    const first = await journal.begin(input(0, 'primary-bot'));
    await journal.confirmed(first.key, ['101']);
    await refuseWith(1, 'primary-bot');

    const replay = await claimed(() => journal.begin(input(0, 'reserve-bot')));
    const rest = await claimed(() => journal.begin(input(1, 'reserve-bot')));

    expect(replay).toMatchObject({ acknowledged: true, messageIds: ['101'] });
    expect(rest.acknowledged).toBe(false);
    expect(await operations()).toMatchObject([
      { ordinal: 0, sourceId: 'primary-bot', status: 'ACKED' },
      { ordinal: 1, sourceId: 'reserve-bot', status: 'STARTED' },
    ]);
  });

  it('lets an interrupted failover continue with the sender the next claim picks', async () => {
    await refuseWith(0, 'primary-bot');
    await claimed(() => journal.begin(input(0, 'reserve-bot')));
    await db.telegramManagedPostSendOperation.updateMany({
      where: { postId },
      data: { status: 'READY' },
    });

    await expect(journal.begin(input(0, 'primary-bot'))).rejects.toThrow();
    const attempt = await claimed(() => journal.begin(input(0, 'third-bot')));

    expect(attempt.acknowledged).toBe(false);
    expect(await operations()).toMatchObject([
      { sourceId: 'third-bot', status: 'STARTED' },
    ]);
  });

  it('sends through the primary again when the claim ended between the switch and the send', async () => {
    await refuseWith(0, 'primary-bot');
    const call = jest.fn();
    // The claim is lost after the reserve took the operation, before its request.
    const begin = journal.begin.bind(journal);
    const spy = jest
      .spyOn(journal, 'begin')
      .mockImplementation(async (value) => {
        const attempt = await begin(value);
        await db.telegramManagedPost.update({
          where: { id: postId },
          data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
        });
        return attempt;
      });
    await expect(
      claimed(() =>
        journal.runOperation(input(0, 'reserve-bot'), call, () => ['1']),
      ),
    ).rejects.toThrow();
    spy.mockRestore();
    expect(call).not.toHaveBeenCalled();

    // The next claim starts from the primary sender, whose rights may be back.
    await db.telegramManagedPost.update({
      where: { id: postId },
      data: {
        deliveryClaimOwner: 'owner',
        deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
      },
    });
    const attempt = await claimed(() => journal.begin(input(0, 'primary-bot')));

    expect(attempt.acknowledged).toBe(false);
    expect(await operations()).toMatchObject([
      { sourceId: 'primary-bot', status: 'STARTED' },
    ]);
  });

  it('lists the senders that refused this post and nothing else', async () => {
    await refuseWith(0, 'primary-bot');
    await journal.begin(input(1, 'other-bot'));

    expect(
      await journal.refusedSenders(postId, workspaceId, channelId),
    ).toEqual(['BOT:primary-bot']);
  });

  describe('confirmed 429 (plan 5.5)', () => {
    async function floodWith(ordinal: number, sourceId: string, seconds = 60) {
      const attempt = await journal.begin(input(ordinal, sourceId));
      await journal.rejected(attempt.key, {
        errorCode: 429,
        retryAfterSeconds: seconds,
      });
    }
    const claimedLimited = <T>(call: () => Promise<T>, senders: string[]) =>
      managedPostDeliveryContext.run(
        {
          postId,
          owner: 'owner',
          signal: new AbortController().signal,
          rateLimited: new Set(senders),
        },
        call,
      );

    it('hands only the rejected operation to the reserve while the token is paused', async () => {
      const first = await journal.begin(input(0, 'primary-bot'));
      await journal.confirmed(first.key, ['101']);
      await floodWith(1, 'primary-bot');

      const replay = await claimedLimited(
        () => journal.begin(input(0, 'reserve-bot')),
        ['BOT:primary-bot'],
      );
      const rest = await claimedLimited(
        () => journal.begin(input(1, 'reserve-bot')),
        ['BOT:primary-bot'],
      );

      expect(replay).toMatchObject({ acknowledged: true, messageIds: ['101'] });
      expect(rest.acknowledged).toBe(false);
      expect(await operations()).toMatchObject([
        { ordinal: 0, sourceId: 'primary-bot', status: 'ACKED' },
        {
          ordinal: 1,
          sourceId: 'reserve-bot',
          status: 'STARTED',
          errorCode: null,
        },
      ]);
    });

    it('keeps the paused operation on its bot without the claim authorisation', async () => {
      await floodWith(0, 'primary-bot');

      await expect(
        claimed(() => journal.begin(input(0, 'reserve-bot'))),
      ).rejects.toBeInstanceOf(DeferredManagedPostSendError);

      expect(await operations()).toMatchObject([
        { sourceId: 'primary-bot', status: 'REJECTED', errorCode: 429 },
      ]);
    });

    it('keeps the pause when the claim ended before the reserve sent anything', async () => {
      await floodWith(0, 'primary-bot');
      const [{ retryAt, updatedAt }] = await operations();
      const call = jest.fn();
      const begin = journal.begin.bind(journal);
      const spy = jest
        .spyOn(journal, 'begin')
        .mockImplementation(async (value) => {
          const attempt = await begin(value);
          await db.telegramManagedPost.update({
            where: { id: postId },
            data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
          });
          return attempt;
        });
      await expect(
        claimedLimited(
          () =>
            journal.runOperation(input(0, 'reserve-bot'), call, () => ['1']),
          ['BOT:primary-bot'],
        ),
      ).rejects.toThrow();
      spy.mockRestore();
      expect(await operations()).toMatchObject([
        {
          sourceId: 'primary-bot',
          status: 'REJECTED',
          errorCode: 429,
          retryAt,
          updatedAt,
        },
      ]);

      // The next claim starts from the primary again: it is not called, and
      // the reserve can still take over.
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          deliveryClaimOwner: 'owner',
          deliveryClaimExpiresAt: new Date(Date.now() + 30_000),
        },
      });
      await expect(
        claimed(() =>
          journal.runOperation(input(0, 'primary-bot'), call, () => ['1']),
        ),
      ).rejects.toBeInstanceOf(DeferredManagedPostSendError);
      expect(call).not.toHaveBeenCalled();
      await claimedLimited(
        () => journal.begin(input(0, 'reserve-bot')),
        ['BOT:primary-bot'],
      );
      expect(await operations()).toMatchObject([
        { sourceId: 'reserve-bot', status: 'STARTED' },
      ]);
    });

    it('lets any sender take the operation once the pause is over', async () => {
      await floodWith(0, 'primary-bot');
      await db.telegramManagedPostSendOperation.updateMany({
        where: { postId },
        data: { retryAt: new Date(Date.now() - 1000) },
      });

      await claimed(() => journal.begin(input(0, 'reserve-bot')));

      expect(await operations()).toMatchObject([
        { sourceId: 'reserve-bot', status: 'STARTED' },
      ]);
    });

    it.each(['STARTED', 'UNKNOWN'])(
      'never hands a %s operation over even with the authorisation',
      async (status) => {
        await journal.begin(input(0, 'primary-bot'));
        await db.telegramManagedPostSendOperation.updateMany({
          where: { postId },
          data: { status, errorCode: 429 },
        });

        await expect(
          claimedLimited(
            () => journal.begin(input(0, 'reserve-bot')),
            ['BOT:primary-bot'],
          ),
        ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);
      },
    );

    it('reports the limited senders, token evidence from another channel and the channel slot', async () => {
      await floodWith(0, 'primary-bot');
      const limited = await journal.rateLimitedSenders(
        postId,
        workspaceId,
        channelId,
      );
      expect(limited.senders).toEqual(['BOT:primary-bot']);
      expect(limited.pauseMs).toBe(60_000);
      // A rejected request is not a delivered message: the slot is still free.
      expect(await journal.channelSlotFree(channelId)).toBe(true);
      expect(
        await journal.tokenRateLimitedElsewhere('primary-bot', channelId),
      ).toBe(false);
      expect(
        await journal.tokenRateLimitedElsewhere(
          'primary-bot',
          'another-channel',
        ),
      ).toBe(true);
      const first = await journal.begin(input(1, 'primary-bot'));
      expect(await journal.channelSlotFree(channelId)).toBe(false);
      await journal.confirmed(first.key, ['5']);
      expect(
        await journal.channelSlotFree(channelId, new Date(Date.now() + 2000)),
      ).toBe(true);
    });
  });

  describe('change of transport', () => {
    // Each transport renders its own request, so the payload hash differs.
    const via = (
      sourceType: 'BOT' | 'MTPROTO',
      ordinal = 0,
    ): ManagedPostSendInput => ({
      ...input(ordinal, sourceType === 'BOT' ? 'bot' : 'account'),
      sourceType,
      payloadHash: managedPostSendPayloadHash({ sourceType, ordinal }),
    });
    const noRights = () =>
      Object.assign(
        new Error('The selected Telegram account no longer has posting rights'),
        {
          code: 403,
          errorCode: 403,
          errorMessage: 'CHAT_WRITE_FORBIDDEN',
          explicitRejected: true,
        },
      );

    it('publishes through the bot when the account lost its posting rights', async () => {
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'SCHEDULED',
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
        },
      });
      const sent: string[] = [];
      const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        {
          publishManagedPost: async () => {
            const refused =
              managedPostDeliveryContext.getStore()?.refusedSenders;
            const type = refused?.has('MTPROTO:account') ? 'BOT' : 'MTPROTO';
            await journal.runOperation(
              via(type),
              () => {
                sent.push(type);
                return type === 'BOT'
                  ? Promise.resolve('77')
                  : Promise.reject(noRights());
              },
              (id) => [id],
            );
            await db.telegramManagedPost.update({
              where: { id: postId },
              data: { status: 'PUBLISHED' },
            });
          },
        } as never,
        journal,
        {} as never,
      );

      await dispatcher.dispatch({
        id: postId,
        workspaceId,
        telegramChannelId: channelId,
      });
      const row = () =>
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
      for (let i = 0; i < 100 && (await row()).deliveryClaimOwner; i++)
        await new Promise((resolve) => setTimeout(resolve, 20));

      expect(sent).toEqual(['MTPROTO', 'BOT']);
      expect((await row()).status).toBe('PUBLISHED');
      expect(await operations()).toMatchObject([
        { sourceType: 'BOT', status: 'ACKED', messageIds: ['77'] },
      ]);
    });

    it('returns to the account after the bot refused too', async () => {
      const attempt = await journal.begin(via('BOT'));
      await journal.rejected(attempt.key, { errorCode: 401 });

      await claimed(() => journal.begin(via('MTPROTO')));

      expect(await operations()).toMatchObject([
        {
          sourceType: 'MTPROTO',
          status: 'STARTED',
          payloadHash: via('MTPROTO').payloadHash,
        },
      ]);
    });

    it.each(['STARTED', 'UNKNOWN', 'BLOCKED', 'ACKED'])(
      'never sends a %s post again through the other transport',
      async (status) => {
        await journal.begin(via('BOT'));
        await db.telegramManagedPostSendOperation.updateMany({
          where: { postId },
          data: { status },
        });

        await expect(
          claimed(() => journal.begin(via('MTPROTO'))),
        ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);
        expect(await operations()).toMatchObject([
          { sourceType: 'BOT', status },
        ]);
      },
    );

    it('does not start an operation that another executor handed over meanwhile', async () => {
      await journal.begin(via('MTPROTO'));
      await db.telegramManagedPostSendOperation.updateMany({
        where: { postId },
        data: { status: 'READY' },
      });
      const operation = db.telegramManagedPostSendOperation;
      const stale = new TelegramManagedPostSendJournalService({
        $queryRaw: db.$queryRaw.bind(db),
        telegramManagedPost: db.telegramManagedPost,
        telegramManagedPostSendOperation: {
          createMany: operation.createMany.bind(operation),
          updateMany: operation.updateMany.bind(operation),
          findUniqueOrThrow: async (
            args: Parameters<typeof operation.findUniqueOrThrow>[0],
          ) => {
            const row = await operation.findUniqueOrThrow(args);
            const { sourceType, sourceId, payloadHash } = via('BOT');
            await operation.updateMany({
              where: { postId },
              data: { sourceType, sourceId, payloadHash },
            });
            return row;
          },
        },
      } as never);

      await expect(
        claimed(() => stale.begin(via('MTPROTO'))),
      ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);
      expect(await operations()).toMatchObject([
        { sourceType: 'BOT', status: 'READY', attemptCount: 1 },
      ]);
    });

    it('refuses another payload from a sender of the same transport', async () => {
      await refuseWith(0, 'primary-bot');

      await expect(
        claimed(() =>
          journal.begin({
            ...input(0, 'reserve-bot'),
            payloadHash: managedPostSendPayloadHash({ text: 'edited' }),
          }),
        ),
      ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);
      expect(await operations()).toMatchObject([
        { sourceId: 'primary-bot', status: 'SENDER_REFUSED' },
      ]);
    });

    it('finishes a post with the transport that delivered its first part before a crash', async () => {
      const first = await journal.begin(via('BOT'));
      await journal.confirmed(first.key, ['101']);
      await journal.begin(via('BOT', 1));
      await db.telegramManagedPostSendOperation.updateMany({
        where: { postId, ordinal: 1 },
        data: { status: 'READY' },
      });
      // The crash came before the post itself stored message 101.
      await db.telegramManagedPost.update({
        where: { id: postId },
        data: {
          status: 'SCHEDULED',
          deliveryClaimOwner: null,
          deliveryClaimExpiresAt: null,
        },
      });
      const acceptedVia: unknown[] = [];
      const dispatcher = new TelegramManagedPostDeliveryDispatcherService(
        db as never,
        {
          publishManagedPost: async () => {
            acceptedVia.push(
              managedPostDeliveryContext.getStore()?.acceptedVia,
            );
            await db.telegramManagedPost.update({
              where: { id: postId },
              data: { status: 'PUBLISHED' },
            });
          },
        } as never,
        journal,
        {} as never,
      );

      await dispatcher.dispatch({
        id: postId,
        workspaceId,
        telegramChannelId: channelId,
      });
      const row = () =>
        db.telegramManagedPost.findUniqueOrThrow({ where: { id: postId } });
      for (let i = 0; i < 100 && (await row()).deliveryClaimOwner; i++)
        await new Promise((resolve) => setTimeout(resolve, 20));

      expect(acceptedVia).toEqual(['BOT']);
    });

    it('keeps a partly delivered post on its transport', async () => {
      const first = await journal.begin(via('BOT'));
      await journal.confirmed(first.key, ['101']);
      const second = await journal.begin(via('BOT', 1));
      await journal.rejected(second.key, { errorCode: 401 });

      for (const ordinal of [0, 1])
        await expect(
          claimed(() => journal.begin(via('MTPROTO', ordinal))),
        ).rejects.toBeInstanceOf(AmbiguousManagedPostSendError);
      expect(await operations()).toMatchObject([
        { sourceType: 'BOT', status: 'ACKED' },
        { sourceType: 'BOT', status: 'SENDER_REFUSED' },
      ]);
    });
  });
});
