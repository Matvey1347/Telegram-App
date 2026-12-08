import { CRM_NO_REPLY_DELAY_MS, deriveCrmBoardStatus } from '@telegram-system/shared';
import { assertCrmFollowUpEligible, TelegramCrmUnansweredFollowUpService } from './telegram-crm-unanswered-follow-up.service';
import { applyCrmTelegramScheduleUpdate } from './telegram-crm-telegram-schedule';

describe('CRM client status', () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const lastOutboundAt = new Date(now - CRM_NO_REPLY_DELAY_MS).toISOString();
  const waiting = { manualSalesStatus: 'INTERESTED', lastInboundAt: null, lastOutboundAt } as const;

  it('waits the complete three days and uses the latest move or outbound timestamp', () => {
    expect(deriveCrmBoardStatus(waiting, now - 1)).toBe('INTERESTED');
    expect(deriveCrmBoardStatus(waiting, now)).toBe('NO_REPLY');
    expect(deriveCrmBoardStatus({ ...waiting, salesStatusChangedAt: new Date(now - 1).toISOString() }, now)).toBe('INTERESTED');
  });

  it('classifies a client with an unanswered outbound even without a manual status', () => {
    const client = { ...waiting, manualSalesStatus: null };
    expect(deriveCrmBoardStatus(client, now)).toBe('NO_REPLY');
    expect(deriveCrmBoardStatus({ ...client, lastOutboundAt: null }, now)).toBe('UNCLASSIFIED');
    expect(deriveCrmBoardStatus({ ...client, lastInboundAt: lastOutboundAt }, now)).toBe('UNCLASSIFIED');
    expect(deriveCrmBoardStatus({ ...client, hasScheduledTelegramMessages: true }, now)).toBe('SCHEDULED');
  });

  it('preserves a refusal and recognizes a newer reply or pending scheduled message', () => {
    expect(deriveCrmBoardStatus({ ...waiting, manualSalesStatus: 'CLOSED', hasScheduledTelegramMessages: true }, now)).toBe('CLOSED');
    expect(deriveCrmBoardStatus({ ...waiting, hasScheduledTelegramMessages: true }, now)).toBe('SCHEDULED');
    expect(deriveCrmBoardStatus({ ...waiting, lastInboundAt: new Date(now - 1).toISOString() }, now)).toBe('INTERESTED');
    expect(deriveCrmBoardStatus({ ...waiting, manualSalesStatus: 'HUMAN_REVIEW' }, now)).toBe('HUMAN_REVIEW');
  });

  it('rejects a recipient page if the operator switched workspace', async () => {
    const prisma = { telegramAdvertiser: { findMany: jest.fn() } };
    const authorization = { require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-b' }) };
    const followUp = new TelegramCrmUnansweredFollowUpService(prisma as never, authorization as never);
    await expect(followUp.list('operator', 'workspace-a')).rejects.toThrow('CRM_WORKSPACE_CHANGED');
    expect(prisma.telegramAdvertiser.findMany).not.toHaveBeenCalled();
  });

  it('rejects the send when the client replied after the recipient list was loaded', async () => {
    const prisma = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({
          ...waiting, lastOutboundAt: new Date(lastOutboundAt), lastInboundAt: new Date(now - 10), salesStatusChangedAt: null,
        }),
      },
    };
    await expect(assertCrmFollowUpEligible(prisma as never, 'workspace', 'conversation', 'client', lastOutboundAt))
      .rejects.toThrow('CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE');
    expect(prisma.telegramAdvertiser.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ workspaceId: 'workspace', id: 'client' }),
    }));
  });

  it.each([[false, 0], [true, 1]])('distinguishes cancellation from confirmed delivery (%s)', async (sent, count) => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ sent, changed: true }]),
      telegramAdvertiser: { updateMany: jest.fn().mockResolvedValue({ count }) },
    };
    await expect(applyCrmTelegramScheduleUpdate(tx as never, { workspaceId: 'workspace', accountId: 'account' },
      { id: 'conversation', contactId: 'client' },
      { type: 'schedule.removed', telegramUserId: '123', scheduledIds: [17], sentIds: sent ? [17] : [] },
    )).resolves.toBe(1);
    expect(tx.telegramAdvertiser.updateMany).toHaveBeenCalledTimes(count);
    if (sent) {
      expect(tx.telegramAdvertiser.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ manualSalesStatus: 'INTERESTED' }),
        where: expect.objectContaining({
          workspaceId: 'workspace', id: 'client',
          OR: [{ manualSalesStatus: null }, { manualSalesStatus: { notIn: ['CLOSED', 'DO_NOT_CONTACT', 'VIP', 'VP'] } }],
        }),
      }));
    }
  });
});
