import { AI_POSTING_BACKGROUND_STALE_RUN_MS, recoverInterruptedAiPostingRun } from './telegram-ai-posting-progress';

describe('recoverInterruptedAiPostingRun', () => {
  const scope = { workspaceId: 'workspace', telegramChannelId: 'channel' };
  const existingFailure = { publicationIndex: 2, code: 'AI_POSTING_TEXT_EMPTY' };
  const run = {
    id: 'run',
    status: 'RUNNING',
    version: 2,
    updatedAt: new Date(Date.now() - AI_POSTING_BACKGROUND_STALE_RUN_MS - 1000),
    requestedCount: 3,
    publications: {
      background: true,
      items: [{ publicationIndex: 0 }],
      plannedSlots: [
        { publicationIndex: 0, topic: 'First' },
        { publicationIndex: 1, topic: 'Second', editorialAssignment: { postcardOrdinal: 11 } },
        { publicationIndex: 2, topic: 'Third' },
      ],
    },
    failures: [existingFailure],
  };

  it('makes only the unfinished slot retryable and fences a concurrent checkpoint', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = { telegramAiPostingTestRun: { updateMany } } as unknown as Parameters<typeof recoverInterruptedAiPostingRun>[0];

    const recovered = await recoverInterruptedAiPostingRun(db, scope, run);

    expect(recovered).toEqual({ status: 'INTERRUPTED', version: 3, failures: [
      existingFailure,
      { publicationIndex: 1, topic: 'Second', editorialAssignment: { postcardOrdinal: 11 },
        code: 'AI_POSTING_GENERATION_INTERRUPTED', retryText: true },
    ] });
    expect(updateMany).toHaveBeenCalledWith({
      where: { ...scope, id: run.id, version: 2, status: 'RUNNING', updatedAt: run.updatedAt },
      data: { status: 'INTERRUPTED', version: { increment: 1 }, failures: recovered?.failures },
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(recoverInterruptedAiPostingRun(db, scope, run)).resolves.toBeNull();
  });

  it('does not write for an active worker or an inline run', async () => {
    const updateMany = jest.fn();
    const db = { telegramAiPostingTestRun: { updateMany } } as unknown as Parameters<typeof recoverInterruptedAiPostingRun>[0];
    await expect(recoverInterruptedAiPostingRun(db, scope, { ...run, updatedAt: new Date() })).resolves.toBeNull();
    await expect(recoverInterruptedAiPostingRun(db, scope, { ...run, publications: [] })).resolves.toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });
});
