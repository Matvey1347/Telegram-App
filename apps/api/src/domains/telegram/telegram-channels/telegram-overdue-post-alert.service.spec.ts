import {
  OVERDUE_POST_ALERT_AFTER_MS,
  TelegramOverduePostAlertService,
} from './telegram-overdue-post-alert.service';

const now = new Date('2026-12-12T12:00:00Z');
const late = new Date(now.getTime() - OVERDUE_POST_ALERT_AFTER_MS - 60_000);

const post = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  workspaceId: 'ws',
  title: 'Ad',
  status: 'SCHEDULED',
  scheduledAt: late,
  lastError: null,
  deliveryClaimOwner: null,
  deliveryClaimExpiresAt: null,
  telegramIdVerificationStatus: 'UNVERIFIED',
  telegramRemoteStatus: 'NONE',
  telegramChannel: { title: 'Channel' },
  ...over,
});

function setup(posts: unknown[], known: unknown[] = [], sendStatus = 'SENT') {
  const prisma = {
    telegramManagedPost: { findMany: jest.fn().mockResolvedValue(posts) },
    telegramManagedPostOverdueAlert: {
      findMany: jest.fn().mockResolvedValue(known),
      upsert: jest.fn().mockResolvedValue({}),
    },
  };
  const bot = {
    sendToWorkspace: jest.fn().mockResolvedValue({ status: sendStatus }),
  };
  const moduleRef = { resolve: jest.fn().mockResolvedValue(bot) };
  const service = new TelegramOverduePostAlertService(
    prisma as never,
    moduleRef as never,
  );
  return { service, prisma, bot };
}

describe('TelegramOverduePostAlertService', () => {
  it('reports an overdue unpublished post exactly once', async () => {
    const { service, prisma, bot } = setup([post()]);
    expect(await service.processOverdue(now)).toMatchObject({ sent: 1 });
    expect(bot.sendToWorkspace).toHaveBeenCalledTimes(1);
    const text = bot.sendToWorkspace.mock.calls[0][1] as string;
    expect(text).toContain('Channel');
    expect(text).toContain('Для T3 Code');
    const row = prisma.telegramManagedPostOverdueAlert.upsert.mock.calls[0][0];
    // The next pass sees the stored reason and stays silent.
    const again = setup([post()], [{ postId: 'p1', reasonKey: row.create.reasonKey }]);
    expect(await again.service.processOverdue(now)).toMatchObject({ sent: 0 });
    expect(again.bot.sendToWorkspace).not.toHaveBeenCalled();
  });

  it('reports again only when the reason changes', async () => {
    const first = setup([post()]);
    await first.service.processOverdue(now);
    const key =
      first.prisma.telegramManagedPostOverdueAlert.upsert.mock.calls[0][0].create
        .reasonKey;
    const changed = setup([post({ lastError: 'chat not found' })], [
      { postId: 'p1', reasonKey: key },
    ]);
    expect(await changed.service.processOverdue(now)).toMatchObject({ sent: 1 });
  });

  it('queries only unpublished, unsent, non-test, linked-workspace posts', async () => {
    const { service, prisma } = setup([]);
    await service.processOverdue(now);
    const where = prisma.telegramManagedPost.findMany.mock.calls[0][0].where;
    expect(where.status.in).not.toContain('PUBLISHED');
    expect(where.telegramMessageIds).toEqual({ isEmpty: true });
    expect(where.telegramRemoteStatus).toEqual({ not: 'PUBLISHED' });
    expect(where.sendOperations).toEqual({
      none: { messageIds: { isEmpty: false } },
    });
    expect(where.telegramChannel).toEqual({ isTest: false });
    expect(where.workspace).toEqual({ telegramNotificationChatId: { not: null } });
    expect(where.scheduledAt.lte.getTime()).toBe(
      now.getTime() - OVERDUE_POST_ALERT_AFTER_MS,
    );
  });

  it('does nothing and writes nothing when no post is overdue', async () => {
    const { service, prisma, bot } = setup([]);
    expect(await service.processOverdue(now)).toEqual({
      checked: 0,
      sent: 0,
      failed: 0,
    });
    expect(prisma.telegramManagedPostOverdueAlert.findMany).not.toHaveBeenCalled();
    expect(bot.sendToWorkspace).not.toHaveBeenCalled();
  });

  it('a failed report does not throw, is not recorded and is retried', async () => {
    const refused = setup([post()], [], 'NOT_CONFIGURED');
    expect(await refused.service.processOverdue(now)).toMatchObject({
      sent: 0,
      failed: 1,
    });
    expect(
      refused.prisma.telegramManagedPostOverdueAlert.upsert,
    ).not.toHaveBeenCalled();
    const broken = setup([post(), post({ id: 'p2' })]);
    broken.bot.sendToWorkspace.mockRejectedValueOnce(new Error('network'));
    expect(await broken.service.processOverdue(now)).toMatchObject({
      sent: 1,
      failed: 1,
    });
  });
});
