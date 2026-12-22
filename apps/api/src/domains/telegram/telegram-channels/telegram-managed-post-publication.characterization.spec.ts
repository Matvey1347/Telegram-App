// STRUCT-09 baseline: pins how publication, cancellation and return-to-draft
// behave today, so a later split of the service cannot change it unnoticed.
import { ConflictException, Logger } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { productionOperatorRequest } from '@api/telegram/shared/mtproto/production-recovery-relay-context';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { PublicationSlotOccupiedError } from './telegram-managed-post-publication-slot';

type Doubles = Partial<
  Record<
    'prisma' | 'mtproto' | 'access' | 'revisions' | 'groups' | 'publisher',
    object
  >
>;

const build = (doubles: Doubles) =>
  new TelegramManagedPostPublicationService(
    (doubles.prisma ?? {}) as never,
    (doubles.mtproto ?? {}) as never,
    {} as never,
    {} as never,
    (doubles.access ?? {}) as never,
    { workspace: () => Promise.resolve('ws') } as never,
    {} as never,
    (doubles.revisions ?? {}) as never,
    (doubles.groups ?? {}) as never,
    { attachManagedPostIcons: (posts: unknown[]) => posts } as never,
    (doubles.publisher ?? {}) as never,
  );

type Write = { where: object; data: { deliveryClaimOwner?: string | null } };

const failingPublisher = (error: Error) => ({
  publishManagedPost: jest.fn().mockRejectedValue(error),
});

describe('publication failure record', () => {
  type Row = { status: string; deliveryClaimOwner: string | null };

  // Applies the service's write to one row the way the database would.
  const rowPrisma = (row: Row) => ({
    telegramManagedPost: {
      updateMany: ({
        where,
        data,
      }: {
        where: { OR: Row[] };
        data: Partial<Row>;
      }) => {
        const hit = where.OR.some(
          (rule) =>
            rule.status === row.status &&
            rule.deliveryClaimOwner === row.deliveryClaimOwner,
        );
        if (hit) Object.assign(row, data);
        return Promise.resolve({ count: Number(hit) });
      },
    },
  });

  const publishAsOwner = (row: Row, error: Error, signal: AbortSignal) =>
    managedPostDeliveryContext.run(
      { postId: 'post', owner: 'me', signal },
      () =>
        build({
          prisma: rowPrisma(row),
          publisher: failingPublisher(error),
        }).publishManagedPost('ws', 'channel', 'post'),
    );

  it.each([
    ['DRAFT', null, 'FAILED'],
    ['PUBLISHING', 'me', 'FAILED'],
    ['FAILED', 'me', 'FAILED'],
    ['DRAFT', 'other', 'DRAFT'],
    ['PUBLISHING', 'other', 'PUBLISHING'],
    ['SCHEDULED', null, 'SCHEDULED'],
    ['PUBLISHED', null, 'PUBLISHED'],
  ])('%s claimed by %s ends as %s', async (status, owner, expected) => {
    const row = { status, deliveryClaimOwner: owner };
    const error = new Error('lost response');

    await expect(
      publishAsOwner(row, error, new AbortController().signal),
    ).rejects.toBe(error);

    expect(row).toEqual({
      status: expected,
      deliveryClaimOwner: owner,
      ...(expected === 'FAILED' && { lastError: 'lost response' }),
    });
  });

  it('leaves the post untouched after the dispatch deadline', async () => {
    const row = { status: 'PUBLISHING', deliveryClaimOwner: 'me' };
    const deadline = new AbortController();
    deadline.abort();

    await expect(
      publishAsOwner(row, new Error('aborted'), deadline.signal),
    ).rejects.toThrow('aborted');

    expect(row.status).toBe('PUBLISHING');
  });

  it('does not mark a post failed when its slot is occupied', async () => {
    const row = { status: 'DRAFT', deliveryClaimOwner: null };
    const occupied = new PublicationSlotOccupiedError('occupied');

    await expect(
      publishAsOwner(row, occupied, new AbortController().signal),
    ).rejects.toBe(occupied);

    expect(row.status).toBe('DRAFT');
  });

  it('keeps the publisher error when the failure record cannot be saved', async () => {
    const error = new Error('Telegram 502');
    const service = build({
      prisma: {
        telegramManagedPost: {
          updateMany: () => Promise.reject(new Error('database down')),
        },
      },
      publisher: failingPublisher(error),
    });

    await expect(
      service.publishManagedPost('ws', 'channel', 'post'),
    ).rejects.toBe(error);
  });
});

describe('batch ownership and manual retry', () => {
  it('refuses a batch-owned post, except from the batch lifecycle', async () => {
    const publisher = { publishManagedPost: jest.fn().mockResolvedValue({}) };
    const service = build({
      prisma: {
        telegramPostBatchDelivery: { count: () => Promise.resolve(1) },
      },
      publisher,
    });

    await expect(
      service.publishManagedPost('ws', 'channel', 'post'),
    ).rejects.toThrow('Batch-owned posts');
    expect(publisher.publishManagedPost).not.toHaveBeenCalled();

    await service.publishBatchManagedPost(
      'ws',
      'channel',
      'post',
      'CAPTION_THEN_TEXT',
    );
    expect(publisher.publishManagedPost).toHaveBeenCalledTimes(1);
  });

  it('publishes immediately as the user and relays progress', async () => {
    const publishManagedPost = jest.fn().mockResolvedValue({ id: 'post' });
    const service = build({
      prisma: {
        telegramManagedPost: { findFirst: () => Promise.resolve(null) },
        telegramManagedPostSendOperation: { deleteMany: jest.fn() },
      },
      publisher: { publishManagedPost },
    });
    const onProgress = jest.fn();

    await expect(
      service.publishManagedPostNow('user', 'channel', 'post', {}, onProgress),
    ).resolves.toEqual({ id: 'post' });

    const args = publishManagedPost.mock.calls[0] as unknown[];
    expect(args.slice(0, 7)).toEqual([
      'ws',
      'channel',
      'post',
      undefined,
      'IMAGES_THEN_TEXT',
      'user',
      false,
    ]);
    (args[7] as (stage: string) => void)('SCHEDULING_AGAIN');
    expect(onProgress).toHaveBeenCalledWith(
      { stage: 'SCHEDULING_AGAIN', message: undefined },
      1,
      1,
    );
  });

  it('keeps every send operation for an operator recovery request', async () => {
    const deleteMany = jest.fn();
    const service = build({
      prisma: {
        telegramManagedPost: { findFirst: () => Promise.resolve(null) },
        telegramManagedPostSendOperation: { deleteMany },
      },
      publisher: { publishManagedPost: () => Promise.resolve({}) },
    });

    await productionOperatorRequest.run({} as never, () =>
      service.publishManagedPostNow('user', 'channel', 'post', {}),
    );

    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe('scheduling', () => {
  it('rejects a past instant before any write or send', async () => {
    const publisher = { publishManagedPost: jest.fn() };
    await expect(
      build({ publisher }).scheduleManagedPost('user', 'channel', 'post', {
        scheduledAt: new Date(Date.now() - 1000).toISOString(),
      }),
    ).rejects.toThrow('Schedule date must be in the future');
    expect(publisher.publishManagedPost).not.toHaveBeenCalled();
  });
});

describe('scheduling writes and hand-off', () => {
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const scheduling = (publish: jest.Mock) => {
    const calls: unknown[] = [];
    const record = (name: string) => (args: unknown) => {
      calls.push([name, args]);
      return Promise.resolve({ count: 1 });
    };
    const service = build({
      prisma: {
        telegramManagedPost: { updateMany: record('post') },
        telegramManagedPostSendOperation: { deleteMany: record('operations') },
      },
      publisher: { publishManagedPost: publish },
    });
    return { service, calls };
  };

  it('resets only definite rejections before handing over to publication', async () => {
    const publish = jest.fn().mockResolvedValue({ id: 'post' });
    const { service, calls } = scheduling(publish);
    const facade = jest.spyOn(service, 'publishManagedPost');

    await service.scheduleManagedPost('user', 'channel', 'post', {
      scheduledAt: at,
    });

    expect(calls).toEqual([
      [
        'post',
        {
          where: {
            id: 'post',
            workspaceId: 'ws',
            telegramChannelId: 'channel',
          },
          data: { publicationSlotId: null },
        },
      ],
      [
        'operations',
        {
          where: {
            postId: 'post',
            workspaceId: 'ws',
            channelId: 'channel',
            status: { in: ['BLOCKED', 'SENDER_REFUSED', 'REJECTED'] },
          },
        },
      ],
    ]);
    expect(facade).toHaveBeenCalledTimes(1);
  });

  it('sends the autopilot bot schedule straight to the publisher', async () => {
    const lost = new Error('lost response');
    const publish = jest.fn().mockRejectedValue(lost);
    const { service, calls } = scheduling(publish);

    await expect(
      service.scheduleManagedPost(
        'user',
        'channel',
        'post',
        { scheduledAt: at },
        undefined,
        true,
      ),
    ).rejects.toBe(lost);

    expect(calls).toEqual([]);
    expect(publish.mock.calls[0]).toEqual([
      'ws',
      'channel',
      'post',
      new Date(at),
      'CAPTION_THEN_TEXT',
      'user',
      false,
      undefined,
      { publicationSlotId: undefined },
    ]);
  });

  it('schedules natively through the publication entry point', async () => {
    const { service } = scheduling(jest.fn().mockResolvedValue({}));
    const facade = jest.spyOn(service, 'publishManagedPost');

    await service.scheduleManagedPostNatively(
      'ws',
      'channel',
      'post',
      new Date(at),
    );

    expect(facade).toHaveBeenCalledWith(
      'ws',
      'channel',
      'post',
      new Date(at),
      'IMAGES_THEN_TEXT',
      undefined,
      true,
    );
  });
});

const channel = { username: null, telegramChatId: '-1000000000002' };
const scheduledPost = () => ({
  id: 'post',
  telegramChannelId: 'channel',
  telegramChannel: channel,
  status: 'SCHEDULED',
  origin: 'SYSTEM',
  text: 'Fixture',
  imageUrls: [],
  mediaItems: null,
  scheduledAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 3_600_000),
  sourceType: TelegramSourceType.MTPROTO,
  sourceId: 'sender',
  telegramScheduledMessageIds: ['101'],
  groupId: null,
});
const access = {
  connectedAccount: () => Promise.resolve({ id: 'sender' }),
  mtprotoChannelReference: () => channel,
  accountCredentials: () => ({}),
};

describe('cancelling a native schedule', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps the claim when the delete outcome is unknown', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const post = scheduledPost();
    const updateMany = jest
      .fn<Promise<{ count: number }>, [Write]>()
      .mockResolvedValue({ count: 1 });
    const lost = new Error('timeout');
    const service = build({
      prisma: {
        telegramManagedPost: {
          updateMany,
          findFirst: () => Promise.resolve(null),
        },
      },
      mtproto: {
        getScheduledHistory: () =>
          Promise.resolve([
            {
              id: '101',
              text: post.text,
              mediaKind: null,
              date: post.scheduledAt.toISOString(),
            },
          ]),
        deleteScheduledPost: () => Promise.reject(lost),
      },
      access,
    });

    await expect(
      service.cancelScheduledManagedPost('ws', post as never),
    ).rejects.toBe(lost);

    // Only the claim was written: nothing releases or acknowledges it.
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany.mock.calls[0][0].data.deliveryClaimOwner).toMatch(
      /^native-cancel:/,
    );
  });
});

describe('claiming a native schedule', () => {
  it('sends nothing to Telegram when the per-post claim is lost', async () => {
    const updateMany = jest
      .fn<Promise<{ count: number }>, [Write]>()
      .mockResolvedValue({ count: 0 });
    const mtproto = {
      getScheduledHistory: jest.fn(),
      deleteScheduledPost: jest.fn(),
    };
    const service = build({
      prisma: {
        telegramManagedPost: {
          updateMany,
          findFirst: () => Promise.resolve(null),
        },
      },
      mtproto,
      access,
    });

    await expect(
      service.cancelScheduledManagedPost('ws', scheduledPost() as never),
    ).rejects.toThrow('active or requires reconciliation');

    expect(updateMany.mock.calls[0][0].where).toMatchObject({
      id: 'post',
      status: 'SCHEDULED',
      deliveryClaimOwner: null,
      sendOperations: { none: {} },
    });
    expect(mtproto.getScheduledHistory).not.toHaveBeenCalled();
    expect(mtproto.deleteScheduledPost).not.toHaveBeenCalled();
  });
});

describe('returning a scheduled post to draft', () => {
  afterEach(() => jest.restoreAllMocks());

  const setup = (post: object | null) => {
    const update = jest
      .fn<Promise<object>, [Write]>()
      .mockResolvedValue({ id: 'post' });
    const createManagedPostRevision = jest.fn();
    const prisma = {
      telegramManagedPost: {
        findFirst: () => Promise.resolve(post),
        findUnique: () => Promise.resolve({ id: 'post', status: 'DRAFT' }),
        update,
      },
      $transaction: (run: (tx: unknown) => unknown): unknown => run(prisma),
    };
    const service = build({
      prisma,
      revisions: { createManagedPostRevision },
    });
    const cancel = jest
      .spyOn(service, 'cancelScheduledManagedPost')
      .mockResolvedValue('native-cancel-acked:token');
    const run = () =>
      service.returnManagedPostToDraft('user', 'channel', 'post');
    return { run, cancel, update, createManagedPostRevision };
  };

  it('writes the draft only under the cancellation claim it was given', async () => {
    const post = scheduledPost();
    const { run, update, createManagedPostRevision } = setup(post);

    await run();

    expect(createManagedPostRevision).toHaveBeenCalledWith(
      expect.anything(),
      post,
      'before_return_to_draft',
      'user',
    );
    const [{ where, data }] = update.mock.calls[0];
    expect(where).toMatchObject({
      status: 'SCHEDULED',
      scheduledAt: post.scheduledAt,
      deliveryClaimOwner: 'native-cancel-acked:token',
    });
    expect(data).toMatchObject({
      status: 'DRAFT',
      scheduledAt: null,
      deliveryClaimOwner: null,
      telegramScheduledMessageIds: [],
    });
  });

  it('keeps the post scheduled when cancellation fails', async () => {
    const { run, cancel, update } = setup(scheduledPost());
    cancel.mockRejectedValue(new ConflictException('unconfirmed'));

    await expect(run()).rejects.toThrow('unconfirmed');
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['a published post', { status: 'PUBLISHED' }],
    ['a post being sent', { status: 'PUBLISHING' }],
    ['a failed post', { status: 'FAILED' }],
    ['a Telegram-born post', { origin: 'TELEGRAM' }],
  ])('refuses %s without touching Telegram', async (_name, change) => {
    const { run, cancel, update } = setup({ ...scheduledPost(), ...change });

    await expect(run()).rejects.toThrow('returned to draft');
    expect(cancel).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});
