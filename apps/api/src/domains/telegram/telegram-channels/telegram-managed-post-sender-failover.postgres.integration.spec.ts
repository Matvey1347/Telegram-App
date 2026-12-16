import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  AmbiguousManagedPostSendError,
  TelegramManagedPostSendJournalService,
  managedPostSendPayloadHash,
  type ManagedPostSendInput,
} from './telegram-managed-post-send-journal.service';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';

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
    db = new PrismaClient({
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

  it('lists the senders that refused this post and nothing else', async () => {
    await refuseWith(0, 'primary-bot');
    await journal.begin(input(1, 'other-bot'));

    expect(
      await journal.refusedSenders(postId, workspaceId, channelId),
    ).toEqual(['BOT:primary-bot']);
  });
});
