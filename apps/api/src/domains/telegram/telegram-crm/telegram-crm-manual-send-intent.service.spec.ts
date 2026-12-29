const containing = (value: Record<string, unknown>): unknown =>
  expect.objectContaining(value);
import { TelegramCrmManualSendService } from './telegram-crm-manual-send.service';
import { TelegramCrmManualSendIntentService } from './telegram-crm-manual-send-intent.service';
const input = {
  workspaceId: 'workspace',
  conversationId: 'conversation',
  mtprotoAccountId: 'account',
  userId: 'user',
  key: 'stable-key',
  text: 'Message',
  replyToMessageId: 'original',
};
describe('manual text durable intent', () => {
  it('claims before transport and binds actor, text and reply without storing plaintext', async () => {
    const create = jest
      .fn()
      .mockImplementation(({ data }: { data: unknown }) =>
        Promise.resolve(data),
      );
    const prisma = {
      telegramCrmChatOperation: {
        findUnique: jest.fn().mockResolvedValue(null),
        create,
      },
    };
    const service = new TelegramCrmManualSendIntentService(
      prisma as never,
      {} as never,
    );
    const key = await service.claim(input);
    expect(key).toMatch(/^text:/);
    expect(create).toHaveBeenCalledWith(
      containing({
        data: containing({
          status: 'UNKNOWN',
          kind: 'TEXT',
          actorUserId: 'user',
          request: containing({ replyToMessageId: 'original' }),
        }),
      }),
    );
    expect(JSON.stringify(create.mock.calls)).not.toContain('"text":"Message"');
  });
  it('uncertain prior claim blocks all blind retries and changed payloads', async () => {
    let saved: unknown = null;
    const create = jest
      .fn()
      .mockImplementation(({ data }: { data: unknown }) => {
        saved = data;
        return Promise.resolve(data);
      });
    const service = new TelegramCrmManualSendIntentService(
      {
        telegramCrmChatOperation: {
          findUnique: jest
            .fn()
            .mockImplementation(() => Promise.resolve(saved)),
          create,
        },
      } as never,
      {} as never,
    );
    await service.claim(input);
    await expect(service.claim(input)).rejects.toThrow(
      'CHAT_SEND_OUTCOME_UNKNOWN',
    );
    await expect(
      service.claim({ ...input, replyToMessageId: 'different' }),
    ).rejects.toThrow('CHAT_OPERATION_CONFLICT');
    expect(create).toHaveBeenCalledTimes(1);
  });
  it('receipt check is read-only and null does not establish a failed send', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const access = {
      conversation: jest
        .fn()
        .mockResolvedValue({ row: { workspaceId: 'workspace' } }),
    };
    const service = new TelegramCrmManualSendIntentService(
      { telegramCrmMessage: { findFirst } } as never,
      access as never,
    );
    await expect(
      service.lookup('user', 'conversation', 'key'),
    ).resolves.toBeNull();
    expect(access.conversation).toHaveBeenCalledWith(
      'user',
      'conversation',
      true,
    );
  });
});

/** A real sender over real claims; only the database and Telegram are stubs. */
describe('a message Telegram did not take', () => {
  function setup() {
    const claims = new Map<string, { status: string }>();
    type Key = { workspaceId_operationId: { operationId: string } };
    const operation = {
      findUnique: ({ where }: { where: Key }) =>
        Promise.resolve(
          claims.get(where.workspaceId_operationId.operationId) ?? null,
        ),
      create: ({ data }: { data: { operationId: string; status: string } }) => {
        claims.set(data.operationId, data);
        return Promise.resolve(data);
      },
      deleteMany: ({ where }: { where: { operationId: string } }) =>
        Promise.resolve({ count: Number(claims.delete(where.operationId)) }),
      update: ({ where, data }: { where: Key; data: { status: string } }) => {
        const { operationId } = where.workspaceId_operationId;
        claims.set(operationId, { ...claims.get(operationId), ...data });
        return Promise.resolve({});
      },
    };
    const conversation = {
      id: 'conversation',
      workspaceId: 'workspace',
      mtprotoAccountId: 'account',
      telegramAccessHash: 'hash',
      contactId: null,
      contact: null,
      peer: { id: 'peer', telegramUserId: '1', username: null },
    };
    const saved = {
      findUnique: () => Promise.resolve(null),
      create: () =>
        Promise.resolve({
          id: 'message',
          sentAt: new Date(),
          createdAt: new Date(),
        }),
    };
    const tx = {
      $queryRaw: () => Promise.resolve([]),
      telegramCrmDeletedMessage: { findUnique: () => Promise.resolve(null) },
      telegramCrmMessage: saved,
      telegramCrmConversation: { update: () => Promise.resolve({}) },
      $executeRaw: () => Promise.resolve(1),
    };
    const prisma = {
      telegramCrmChatOperation: operation,
      telegramCrmConversation: {
        findFirst: () => Promise.resolve(conversation),
      },
      telegramCrmMessage: saved,
      $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
    };
    const sendText = jest.fn();
    const access = { workspaceId: 'workspace', memberId: 'member' };
    const service = new TelegramCrmManualSendService(
      prisma as never,
      {
        require: () => Promise.resolve(access),
        refresh: () => Promise.resolve(access),
        requireOwnOrAny: () => Promise.resolve(),
        scope: () => Promise.resolve({}),
      } as never,
      {
        withAccountHandle: (
          _workspace: string,
          _account: string,
          _purpose: string,
          work: (handle: object) => Promise<unknown>,
        ) => work({ sendText }),
      } as never,
      { emit: jest.fn() } as never,
      undefined,
      undefined,
      new TelegramCrmManualSendIntentService(prisma as never, {} as never),
    );
    const send = () =>
      service.send('user', 'conversation', {
        text: 'Hello',
        clientIdempotencyKey: 'key',
      });
    return { send, sendText, claims };
  }
  const accepted = {
    telegramMessageId: 7,
    text: 'Hello',
    sentAt: new Date(),
    contentMetadata: {},
  };

  it('is sent by a retry after a proven refusal, exactly once', async () => {
    const { send, sendText, claims } = setup();
    sendText.mockRejectedValueOnce(
      Object.assign(new Error('FLOOD_WAIT_300'), { explicitRejected: true }),
    );
    await expect(send()).rejects.toThrow('FLOOD_WAIT_300');
    expect(claims.size).toBe(0);
    sendText.mockResolvedValueOnce(accepted);
    await send();
    expect([...claims.values()]).toEqual([
      expect.objectContaining({ status: 'CONFIRMED' }),
    ]);
    expect(sendText).toHaveBeenCalledTimes(2);
  });

  it('is never sent again when its outcome is unknown', async () => {
    const { send, sendText } = setup();
    sendText.mockRejectedValueOnce(new Error('connection closed'));
    await expect(send()).rejects.toThrow('connection closed');
    await expect(send()).rejects.toThrow('CHAT_SEND_OUTCOME_UNKNOWN');
    expect(sendText).toHaveBeenCalledTimes(1);
  });
});
