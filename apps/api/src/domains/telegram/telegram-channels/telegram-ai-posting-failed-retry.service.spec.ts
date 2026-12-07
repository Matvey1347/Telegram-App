import { ConflictException, NotFoundException } from '@nestjs/common';
import { TelegramAiPostingFailedRetryService } from './telegram-ai-posting-failed-retry.service';

describe('TelegramAiPostingFailedRetryService', () => {
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-a'),
  };
  const prisma = {
    telegramAiPostingTestRun: { findFirst: jest.fn() },
    aiOperation: { findFirst: jest.fn() },
  };
  const generator = { generate: jest.fn() };
  const service = new TelegramAiPostingFailedRetryService(
    prisma as never,
    workspace as never,
    generator as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.aiOperation.findFirst.mockResolvedValue(null);
    workspace.resolveWorkspaceIdForUser.mockResolvedValue('workspace-a');
    prisma.telegramAiPostingTestRun.findFirst.mockResolvedValue({
      version: 2,
      failures: [
        {
          topic: 'A channel specific topic',
          code: 'AI_POSTING_REVIEW_REJECTED',
        },
      ],
    });
    generator.generate.mockResolvedValue({
      generated: [{ title: 'Regenerated' }],
    });
  });

  it('regenerates the failed topic as a fresh single publication', async () => {
    const onProgress = jest.fn();

    await service.regenerateFailedPublication(
      'user-a',
      'channel-a',
      'run-a',
      0,
      2,
      onProgress,
    );

    expect(prisma.telegramAiPostingTestRun.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'run-a',
        workspaceId: 'workspace-a',
        telegramChannelId: 'channel-a',
      },
      select: expect.objectContaining({ version: true, failures: true, operations: true }),
    });
    expect(generator.generate).toHaveBeenCalledWith(
      'user-a',
      'channel-a',
      1,
      'MANUAL',
      undefined,
      onProgress,
      'A channel specific topic',
    );
  });

  it.each(['AI_POSTING_DRAFT_INVALID', 'AI_POSTING_CAPTION_INVALID'])('routes failed texts to the same saved slot (%s)', async (code) => {
    prisma.telegramAiPostingTestRun.findFirst.mockResolvedValue({
      version: 2, requestedCount: 4, status: 'PARTIAL', publications: [], operations: [],
      failures: [{ code, topic: 'A distinct topic',
        publicationIndex: 2, reasons: ['Ответ должен содержать непустой текст публикации.'] }],
    });
    await service.regenerateFailedPublication('user-a', 'channel-a', 'run-a', 0, 2);
    expect(generator.generate).toHaveBeenCalledWith(
      'user-a', 'channel-a', 1, 'MANUAL', undefined, undefined, 'A distinct topic',
      expect.objectContaining({ id: 'run-a', version: 2, failureIndex: 0, publicationIndex: 2 }),
    );
  });

  it('requires an uncertain paid stage to settle before starting another generation', async () => {
    prisma.aiOperation.findFirst.mockResolvedValueOnce({ id: 'existing-paid-operation' });
    await expect(service.regenerateFailedPublication('user-a', 'channel-a', 'run-a', 0, 2))
      .rejects.toThrow('AI_POSTING_PAID_STAGE_UNCERTAIN');
    expect(prisma.aiOperation.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: 'workspace-a', aiPostingChannelId: 'channel-a', aiPostingTestRunId: 'run-a',
        status: { in: ['RUNNING', 'UNKNOWN'] },
      },
      select: { id: true },
    });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it('retries failures without a topic and rejects stale or missing failures', async () => {
    await expect(
      service.regenerateFailedPublication('user-a', 'channel-a', 'run-a', 0, 1),
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.telegramAiPostingTestRun.findFirst.mockResolvedValue({
      version: 2,
      failures: [{ code: 'AI_POSTING_DRAFT_INVALID' }],
    });
    await service.regenerateFailedPublication(
      'user-a',
      'channel-a',
      'run-a',
      0,
      2,
    );
    expect(generator.generate).toHaveBeenCalledWith(
      'user-a',
      'channel-a',
      1,
      'MANUAL',
      undefined,
      undefined,
      undefined,
    );
    await expect(
      service.regenerateFailedPublication('user-a', 'channel-a', 'run-a', 1, 2),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
