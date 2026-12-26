import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramCrmManualSendIntentService } from './telegram-crm-manual-send-intent.service';
import { TelegramCrmManualSendService } from './telegram-crm-manual-send.service';
import { TelegramCrmRuntimeController } from './telegram-crm-runtime.controller';

const database = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = database ? describe : describe.skip;

integration('local CRM send intent survives a restart', () => {
  it('sends one manual chat message and returns its receipt on replay', async () => {
    const url = new URL(database!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Requires a disposable localhost database');
    const previous = process.env;
    process.env = {
      ...previous,
      NODE_ENV: 'development',
      DATABASE_ENV: 'local',
      DATABASE_URL: 'postgresql://localhost:5432/stand',
      TELEGRAM_TRANSPORT_DISABLED: 'true',
      TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
      TELEGRAM_LOCAL_CRM_MANUAL_SEND: 'true',
    };
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    const marker = `ZZ-20133-${randomUUID()}`;
    try {
      await prisma.workspace.create({ data: { id: marker, name: marker } });
      await prisma.user.create({
        data: {
          id: marker,
          name: marker,
          email: `${marker}@example.invalid`,
          passwordHash: 'test',
        },
      });
      await prisma.workspaceMember.create({
        data: { id: marker, workspaceId: marker, userId: marker },
      });
      await prisma.telegramUserAccountIntegration.create({
        data: {
          id: marker,
          workspaceId: marker,
          label: marker,
          apiId: '1',
          apiHashEncrypted: 'test',
          apiHashIv: 'test',
          apiHashAuthTag: 'test',
        },
      });
      await prisma.telegramCrmPeer.create({
        data: { id: marker, workspaceId: marker, telegramUserId: '42' },
      });
      await prisma.telegramCrmConversation.create({
        data: {
          id: marker,
          workspaceId: marker,
          telegramCrmPeerId: marker,
          mtprotoAccountId: marker,
          telegramDialogId: '42',
          telegramAccessHash: '123',
        },
      });
      const handle = {
        peerPresence: jest
          .fn()
          .mockResolvedValue({ peerKind: 'PERSON', presence: null }),
        sendText: jest
          .fn()
          .mockResolvedValue({
            telegramMessageId: 123,
            telegramUserId: '42',
            text: 'test message',
            sentAt: new Date(),
            editedAt: null,
            contentMetadata: null,
          }),
      };
      const runtime = {
        withAccountHandle: jest.fn(
          (
            _workspace: string,
            _account: string,
            _purpose: string,
            operation: (value: typeof handle) => Promise<unknown>,
          ) => operation(handle),
        ),
      };
      const authorization = {
        require: jest
          .fn()
          .mockResolvedValue({ workspaceId: marker, memberId: marker }),
        requireOwnOrAny: jest.fn().mockResolvedValue(undefined),
        refresh: jest.fn().mockResolvedValue(undefined),
        scope: jest.fn().mockResolvedValue({}),
      };
      const intents = new TelegramCrmManualSendIntentService(
        prisma as never,
        {} as never,
      );
      const sends = new TelegramCrmManualSendService(
        prisma as never,
        authorization as never,
        runtime as never,
        { emit: jest.fn() } as never,
        undefined,
        undefined,
        intents,
      );
      const controller = new TelegramCrmRuntimeController(
        {} as never,
        {} as never,
        sends,
        {} as never,
        intents,
        {} as never,
        {} as never,
      );
      const dto = { text: 'test message', clientIdempotencyKey: marker };
      const first = await controller.sendLocalChat(
        { sub: marker } as never,
        marker,
        dto,
      );
      const replay = await controller.sendLocalChat(
        { sub: marker } as never,
        marker,
        dto,
      );
      expect(first.idempotentReplay).toBe(false);
      expect(replay.idempotentReplay).toBe(true);
      expect(handle.sendText).toHaveBeenCalledTimes(1);
    } finally {
      process.env = previous;
      await prisma.$disconnect();
    }
  });

  it('refuses to claim an unknown send again from a new connection', async () => {
    const url = new URL(database!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('Requires a disposable localhost database');
    const marker = `ZZ-20133-${randomUUID()}`;
    const input = {
      workspaceId: marker,
      conversationId: marker,
      mtprotoAccountId: marker,
      userId: marker,
      key: 'one-click',
      text: 'test message',
    };
    const connect = () =>
      new PrismaClient({
        adapter: new PrismaPg({ connectionString: database! }),
      });
    const first = connect();
    try {
      await first.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
        await new TelegramCrmManualSendIntentService(
          tx as never,
          {} as never,
        ).claim(input);
      });
      await first.$disconnect();
      const restarted = connect();
      try {
        await expect(
          new TelegramCrmManualSendIntentService(
            restarted as never,
            {} as never,
          ).claim(input),
        ).rejects.toThrow('CHAT_SEND_OUTCOME_UNKNOWN_RECONCILE_TELEGRAM');
        expect(
          await restarted.telegramCrmChatOperation.count({
            where: { workspaceId: marker },
          }),
        ).toBe(1);
      } finally {
        await restarted.telegramCrmChatOperation.deleteMany({
          where: { workspaceId: marker },
        });
        await restarted.$disconnect();
      }
    } finally {
      await first.$disconnect();
    }
  });
});
