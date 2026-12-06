import { pruneDraftImportHistory } from './telegram-draft-import-store';

describe('Draft import history retention', () => {
  it('only checks for sufficiently old terminal rows when there is nothing to prune', async () => {
    const scope = {
      workspaceId: 'workspace',
      channelId: 'channel',
      actorUserId: 'actor',
    };
    const now = new Date('2026-12-06T10:00:00Z');
    const model = {
      findFirst: jest.fn<{ id: string } | null, [unknown]>(() => null),
      findMany: jest.fn(),
      deleteMany: jest.fn(),
    };

    await pruneDraftImportHistory(
      { telegramDraftImportOperation: model } as never,
      scope,
      now,
    );

    expect(model.findFirst.mock.lastCall?.[0]).toMatchObject({
      where: {
        ...scope,
        status: { in: ['SUCCESS', 'PARTIAL', 'FAILED', 'CANCELLED'] },
        updatedAt: { lt: new Date('2026-12-05T09:50:00Z') },
      },
    });
    expect(model.findMany).not.toHaveBeenCalled();
    expect(model.deleteMany).not.toHaveBeenCalled();
  });
});
