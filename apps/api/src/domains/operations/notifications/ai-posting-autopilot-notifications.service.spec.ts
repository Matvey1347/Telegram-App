import { AiPostingAutopilotNotificationsService } from './ai-posting-autopilot-notifications.service';
import { OperationsNotificationPermissionService } from './operations-notification-permission.service';

describe('AiPostingAutopilotNotificationsService', () => {
  it('keeps the report of an ordered batch in the app when Telegram is unreachable', async () => {
    const store = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const service = new AiPostingAutopilotNotificationsService(
      {
        workspaceMember: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'member-1', workspaceId: 'ws-1', userId: 'user-1', role: 'owner', createdAt: new Date(), roleDefinition: null, user: { email: 'member@example.test' } },
          ]),
        },
        $transaction: jest.fn((work: (tx: unknown) => unknown) => work({})),
        operationsNotification: { findMany: jest.fn().mockResolvedValue([]) },
        telegramAiPostingNotificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      } as never,
      store as never,
      { publish: jest.fn(), publishMany: jest.fn() } as never,
      new OperationsNotificationPermissionService(),
      {} as never,
    );
    const send = jest.spyOn(service as never, 'sendToWorkspaceBot' as never);
    const report = {
      workspaceId: 'ws-1', channelId: 'channel-1', runId: 'run-1', destination: 'TELEGRAM_GROUP' as const,
      title: 'Editorial', body: 'Посты сгенерированы · 2 из 2', html: '<b>report</b>',
    };
    send.mockResolvedValueOnce(undefined as never);
    await service.reportManualRun(report);
    expect(store.insertMany).not.toHaveBeenCalled();

    send.mockRejectedValueOnce(new Error('ETIMEDOUT') as never);
    await service.reportManualRun(report);
    expect(JSON.stringify(store.insertMany.mock.calls)).toContain('Посты сгенерированы · 2 из 2');
  });

  it('retries failed Telegram delivery without creating duplicate notifications', async () => {
    const delivery: any = {
      id: 'delivery-1',
      workspaceId: 'ws-1',
      memberId: 'member-1',
      transport: 'TELEGRAM_BOT',
      status: 'PENDING',
      attempts: 0,
    };
    const prisma: any = {
      workspaceMember: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'member-1',
            workspaceId: 'ws-1',
            userId: 'user-1',
            role: 'owner',
            createdAt: new Date(),
            roleDefinition: null,
            user: {
              email: 'member@example.test',
            },
          },
        ]),
      },
      telegramAiPostingNotificationPreference: {
        findMany: jest.fn().mockResolvedValue([
          {
            memberId: 'member-1',
            eventKey: '*',
            channelScopeKey: '*',
            telegramBot: true,
            pwaPush: true,
            email: false,
          },
        ]),
      },
      $transaction: jest.fn((work) => work({})),
      operationsNotification: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'notification-1', recipientMemberId: 'member-1' },
          ]),
      },
      telegramAiPostingNotificationDelivery: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest
          .fn()
          .mockImplementation(async () =>
            (delivery.status === 'PENDING' || delivery.status === 'FAILED') &&
            (!delivery.nextAttemptAt || delivery.nextAttemptAt <= new Date())
              ? [{ ...delivery }]
              : [],
          ),
        updateMany: jest.fn().mockImplementation(async ({ data }: any) => {
          if (data.status === 'SENDING') {
            if (delivery.status === 'SENDING') return { count: 0 };
            delivery.status = 'SENDING';
            delivery.attempts++;
          } else {
            delivery.status = data.status;
            if ('nextAttemptAt' in data)
              delivery.nextAttemptAt = data.nextAttemptAt;
          }
          return { count: 1 };
        }),
      },
    };
    const store: any = {
      insertMany: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'notification-1' }])
        .mockResolvedValueOnce([]),
    };
    const publisher: any = {
      publish: jest.fn().mockResolvedValue({
        attempted: 1,
        delivered: 1,
        failed: 0,
        skipped: 0,
      }),
    };
    const botNotifications: any = {
      sendToWorkspace: jest
        .fn()
        .mockRejectedValueOnce(new Error('temporary'))
        .mockResolvedValueOnce({ status: 'SENT' }),
    };
    const moduleRef: any = {
      resolve: jest.fn().mockResolvedValue(botNotifications),
    };
    const email: any = { send: jest.fn() };
    const service = new AiPostingAutopilotNotificationsService(
      prisma,
      store,
      publisher,
      new OperationsNotificationPermissionService(),
      email,
      moduleRef,
    );
    const input = {
      workspaceId: 'ws-1',
      channelId: 'channel-1',
      runId: 'run-1',
      event: 'CRITICAL_DRAFT_STOCK' as const,
      title: 'Critical stock',
      body: 'Draft count is low',
    };

    const first = await service.notify(input);
    delivery.nextAttemptAt = new Date(Date.now() - 1);
    const second = await service.notify(input);

    expect(first.failed).toBe(1);
    expect(second.failed).toBe(0);
    expect(botNotifications.sendToWorkspace).toHaveBeenCalledTimes(2);
    expect(store.insertMany).toHaveBeenCalledTimes(2);
    // Notification creation is deduped; retries only resume the failed transport.
    expect(publisher.publish).toHaveBeenCalledTimes(1);
    expect(delivery.status).toBe('SENT');
    expect(delivery.attempts).toBe(2);
  });

  it('persists and retries a private report independently of the in-app inbox', async () => {
    const route = {
      id: 'delivery',
      status: 'FAILED',
      attempts: 1,
      workspaceId: 'ws',
      runId: 'run',
      eventKey: 'WEEKLY_REPORT',
      transport: 'TELEGRAM_PRIVATE',
      telegramMessage: '<b>Editorial</b>',
      telegramParseMode: 'HTML',
    };
    const ledger = {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([route]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const prisma = {
      workspaceMember: {
        findMany: jest.fn().mockResolvedValue([{ id: 'member' }]),
      },
      telegramAiPostingNotificationDelivery: ledger,
      $transaction: jest.fn(),
    };
    const delivery = {
      sendToWorkspaceAccount: jest.fn().mockResolvedValue({ status: 'SENT' }),
      sendToWorkspace: jest.fn(),
    };
    const service = new AiPostingAutopilotNotificationsService(
      prisma as never,
      {} as never,
      {} as never,
      { canReceive: () => true, has: () => true } as never,
      {} as never,
      { resolve: async () => delivery } as never,
    );
    await expect(
      service.notify({
        workspaceId: 'ws',
        channelId: 'channel',
        runId: 'run',
        event: 'WEEKLY_REPORT',
        title: 'Editorial',
        body: 'Summary',
        metadata: { telegramHtml: route.telegramMessage },
        destination: 'TELEGRAM_PRIVATE',
      }),
    ).resolves.toMatchObject({ failed: 0, delivered: 1 });
    expect(ledger.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            transport: route.transport,
            telegramMessage: route.telegramMessage,
          }),
        ],
      }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(delivery.sendToWorkspace).not.toHaveBeenCalled();
    expect(delivery.sendToWorkspaceAccount).toHaveBeenCalledWith(
      'ws',
      route.telegramMessage,
      'HTML',
    );
  });

  it('does not deliver to members without notification permission', async () => {
    const prisma: any = {
      workspaceMember: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new AiPostingAutopilotNotificationsService(
      prisma,
      {} as any,
      {} as any,
      new OperationsNotificationPermissionService(),
      {} as any,
    );
    await expect(
      service.notify({
        workspaceId: 'ws',
        channelId: 'channel',
        runId: 'run',
        event: 'WEEKLY_REPORT',
        title: 'Weekly report',
        body: 'Summary',
      }),
    ).resolves.toMatchObject({ recipients: 0 });
  });
});
