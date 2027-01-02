import { PrismaPg } from '@prisma/adapter-pg';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { randomUUID } from 'node:crypto';
import { TelegramSystemBotNotificationsService } from '../../telegram/telegram-system-bot/telegram-system-bot-notifications.service';
import { AgentReportDelivery } from './agent-report-delivery.service';
import { AgentControlService } from './agent-control.service';
import { type AgentDefinition, AgentRegistry } from './agent-registry';
import { AgentsController } from './agents.controller';
import { agentReportGroup, chooseAgentReportGroup } from './agent-report-group';

const url = process.env.AI_USAGE_TEST_DATABASE_URL;
jest.setTimeout(30_000);

(url ? describe : describe.skip)('agent reports in a group', () => {
  const prisma = testPrismaClient({
    adapter: new PrismaPg({ connectionString: url ?? 'postgresql://unused' }),
  });
  const workspaceId = `agent-group-${randomUUID()}`;
  const telegram = jest.fn<Promise<{ status: 'SENT' }>, [string]>();
  const bot = new TelegramSystemBotNotificationsService(
    prisma as never,
    {
      sendSystemMessage: ({ chatId }: { chatId: string }) => telegram(chatId),
    } as never,
  );
  const delivery = new AgentReportDelivery(
    prisma as never,
    { resolve: () => Promise.resolve(bot) } as never,
  );
  const money = { key: 'money', name: 'Money', ownerOnly: true };
  const content = { key: 'content', name: 'Content' };
  const report = async (agent: { key: string; name: string }) => {
    telegram.mockClear();
    const run = await prisma.agentRun.create({
      data: {
        workspaceId,
        agentKey: agent.key,
        trigger: 'SCHEDULE',
        status: 'SUCCEEDED',
        title: 'Report',
        report: { summary: 'Done', sections: [] },
      },
    });
    await delivery.deliver(agent as AgentDefinition, workspaceId);
    const { reportedAt } = await prisma.agentRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    return {
      chats: telegram.mock.calls.map(([chatId]) => chatId),
      reported: reportedAt !== null,
    };
  };
  const workspace = (data: object) =>
    prisma.workspace.update({ where: { id: workspaceId }, data });
  const choose = (chatId: string | null) =>
    chooseAgentReportGroup(prisma as never, workspaceId, chatId);
  const view = () => agentReportGroup(prisma as never, workspaceId);
  const refused = () =>
    new TelegramBotApiError('Forbidden: bot was kicked', 'BLOCKED', {
      explicitRejected: true,
    });

  beforeEach(async () => {
    telegram.mockReset().mockResolvedValue({ status: 'SENT' });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.workspace.create({
      data: {
        id: workspaceId,
        name: 'Agents',
        telegramNotificationUserChatId: 'personal',
        telegramNotificationChatId: 'group',
        telegramNotificationChatTitle: 'Team',
      },
    });
  });
  afterAll(async () => {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it('keeps the previous delivery until the owner chooses the group', async () => {
    expect((await report(money)).chats).toEqual(['personal']);
    expect((await report(content)).chats).toEqual(['group']);
    await workspace({ autopilotNotificationDestination: 'IN_APP' });
    expect((await report(content)).chats).toEqual([]);
    expect(await view()).toEqual({
      connected: { chatId: 'group', title: 'Team' },
      state: 'OFF',
      failedAt: null,
    });
  });

  it('writes every agent to the chosen group and back after it is switched off', async () => {
    await workspace({ autopilotNotificationDestination: 'IN_APP' });
    await choose('group');
    expect(await view()).toMatchObject({ state: 'ON' });
    expect((await report(money)).chats).toEqual(['group']);
    expect((await report(content)).chats).toEqual(['group']);
    await choose(null);
    expect((await report(content)).chats).toEqual([]);
  });

  it('never follows the workspace to a group the owner did not choose', async () => {
    await choose('group');
    await workspace({ telegramNotificationChatId: 'other' });
    expect((await report(money)).chats).toEqual(['personal']);
    expect(await view()).toMatchObject({ state: 'CHANGED' });
    await expect(choose('group')).rejects.toThrow('AGENT_GROUP_CHANGED');
  });

  it('moves a refused message to the personal chat and shows the failure until the group works', async () => {
    await choose('group');
    telegram.mockRejectedValueOnce(refused());
    expect(await report(money)).toEqual({
      chats: ['group', 'personal'],
      reported: true,
    });
    expect((await view()).failedAt).not.toBeNull();
    expect((await report(money)).chats).toEqual(['group']);
    expect((await view()).failedAt).toBeNull();
  });

  it('keeps a refused message for the next time when there is no personal chat', async () => {
    await workspace({ telegramNotificationUserChatId: null });
    await choose('group');
    telegram.mockRejectedValueOnce(refused());
    expect(await report(money)).toEqual({ chats: ['group'], reported: false });
    await delivery.deliver(money as AgentDefinition, workspaceId);
    expect(telegram).toHaveBeenCalledTimes(2);
    expect((await view()).failedAt).toBeNull();
  });

  it('never repeats a message the group may have taken', async () => {
    await choose('group');
    telegram
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(refused());
    expect(await report(money)).toEqual({
      chats: ['group', 'personal'],
      reported: true,
    });
    await delivery.deliver(money as AgentDefinition, workspaceId);
    expect(telegram).toHaveBeenCalledTimes(2);
  });

  it('stops writing to the group in the middle of a delivery', async () => {
    await choose('group');
    telegram.mockImplementationOnce(async () => {
      await choose(null);
      return { status: 'SENT' };
    });
    await prisma.agentRun.createMany({
      data: [1, 2].map((part) => ({
        workspaceId,
        agentKey: money.key,
        trigger: 'SCHEDULE',
        status: 'SUCCEEDED',
        title: `Part ${part}`,
        // Two of these do not fit into one Telegram message.
        report: {
          summary: 'x'.repeat(600),
          sections: [
            { title: 'Numbers', items: Array(6).fill('y'.repeat(400)) },
          ],
        },
      })),
    });
    await delivery.deliver(money as AgentDefinition, workspaceId);
    expect(telegram.mock.calls).toEqual([['group'], ['personal']]);
    expect((await view()).failedAt).toBeNull();
  });

  it('writes nothing to the workspace while the group works', async () => {
    await choose('group');
    const before = await prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
    });
    await report(money);
    expect(
      await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }),
    ).toEqual(before);
  });

  it('asks to connect a group after the chosen one is disconnected', async () => {
    await choose('group');
    await workspace({ telegramNotificationChatId: null });
    expect(await view()).toMatchObject({ connected: null, state: 'OFF' });
  });

  it('lets only the workspace owner see and choose the group', async () => {
    const api = (isOwner: boolean) =>
      new AgentsController(
        {
          can: () => Promise.resolve(true),
          require: () => Promise.resolve({ workspaceId, isOwner }),
        } as never,
        new AgentControlService(
          prisma as never,
          new AgentRegistry(),
          {} as never,
        ),
      );
    const user = { sub: 'user' } as never;
    await expect(
      api(false).reportGroup(user, { chatId: 'group' }),
    ).rejects.toThrow('Forbidden');
    expect(await api(false).overview(user)).not.toHaveProperty('reportGroup');
    expect(await api(true).overview(user)).toMatchObject({
      reportGroup: { state: 'OFF' },
    });
    expect(
      await api(true).reportGroup(user, { chatId: 'group' }),
    ).toMatchObject({ reportGroup: { state: 'ON' } });
  });
});
