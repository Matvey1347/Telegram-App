import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ContentAgentController } from './content-agent.controller';
import { ContentAgentService } from './content-agent.service';

function setup(channelExists = true, allowed = true) {
  const authorization = {
    require: jest.fn().mockImplementation(() => {
      if (!allowed) throw new ForbiddenException();
      return Promise.resolve({ workspaceId: 'w1' });
    }),
  };
  const prisma = {
    telegramChannel: {
      findFirst: jest
        .fn()
        .mockResolvedValue(channelExists ? { id: 'c1' } : null),
    },
  };
  const agent = {
    advise: jest.fn().mockResolvedValue({ action: 'ADVISE' }),
    generateDraft: jest
      .fn()
      .mockResolvedValue({ draft: 'text', check: { ok: true, issues: [] } }),
    checkDraft: jest
      .fn()
      .mockResolvedValue({ check: { ok: true, issues: [] } }),
  };
  const real = new ContentAgentService(prisma as never, {} as never, {} as never);
  const assertChannelInWorkspace = (w: string, c: string) =>
    real.assertChannelInWorkspace(w, c);
  Object.assign(agent, { assertChannelInWorkspace });
  const controller = new ContentAgentController(
    authorization as never,
    agent as never,
  );
  return { authorization, prisma, agent, controller };
}

const user = { sub: 'u1' } as never;

describe('ContentAgentController', () => {
  it('advises for a channel of the caller workspace', async () => {
    const { agent, prisma, authorization, controller } = setup();
    await controller.advise(user, { telegramChannelId: 'c1' });
    expect(authorization.require).toHaveBeenCalledWith(
      'u1',
      'operations.manageAi',
    );
    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c1', workspaceId: 'w1' } }),
    );
    expect(agent.advise).toHaveBeenCalledWith('w1', 'c1');
  });

  it('does not run for a channel of another workspace', async () => {
    const { agent, controller } = setup(false);
    await expect(
      controller.advise(user, { telegramChannelId: 'c9' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(agent.advise).not.toHaveBeenCalled();
  });

  it('refuses callers without the AI management permission', async () => {
    const { agent, controller } = setup(true, false);
    await expect(
      controller.checkDraft(user, {
        telegramChannelId: 'c1',
        text: 'x',
        hasMedia: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(agent.checkDraft).not.toHaveBeenCalled();
  });

  it('passes the draft to the check with a parsed schedule time', async () => {
    const { agent, controller } = setup();
    await controller.checkDraft(user, {
      telegramChannelId: 'c1',
      text: 'Hi',
      hasMedia: true,
      scheduledAt: '2026-12-20T09:00:00.000Z',
    });
    expect(agent.checkDraft).toHaveBeenCalledWith('w1', 'c1', {
      text: 'Hi',
      hasMedia: true,
      scheduledAt: new Date('2026-12-20T09:00:00.000Z'),
    });
  });

  it('generates a draft for a channel of the caller workspace', async () => {
    const { agent, controller } = setup();
    await controller.generateDraft(user, {
      telegramChannelId: 'c1',
      topic: 'sale',
    });
    expect(agent.generateDraft).toHaveBeenCalledWith('u1', 'w1', 'c1', 'sale');
  });

  it('does not generate for a channel of another workspace', async () => {
    const { agent, controller } = setup(false);
    await expect(
      controller.generateDraft(user, { telegramChannelId: 'c9', topic: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(agent.generateDraft).not.toHaveBeenCalled();
  });
});
