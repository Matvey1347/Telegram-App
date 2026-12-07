import { TelegramDraftImportWorker } from './telegram-draft-import-worker.service';
import { checkpointDraftImportItem, claimDraftImportItem } from './telegram-draft-import-store';

jest.mock('./telegram-draft-import-store', () => ({
  ...jest.requireActual('./telegram-draft-import-store'),
  claimDraftImportItem: jest.fn(),
  checkpointDraftImportItem: jest.fn(),
}));

describe('local draft import slot recovery', () => {
  it('lets a later draft run after stalled preparation and fences the late local write', async () => {
    jest.useFakeTimers();
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => { unblock = resolve; });
    const createManagedPost = jest.fn(
      async (_actor: string, _channel: string, dto: { title: string }, hooks: {
        beforeCreate: () => Promise<void>;
        onCreated: (tx: object, id: string) => Promise<void>;
      }) => {
        if (dto.title === 'Stalled') await blocked;
        await hooks.beforeCreate();
        await hooks.onCreated({}, dto.title);
      },
    );
    const claim = (title: string) => ({
      actorUserId: 'actor', workspaceId: 'workspace', channelId: 'channel',
      attempts: 1, item: { ref: title, action: 'CREATE', title },
    });
    jest.mocked(claimDraftImportItem)
      .mockResolvedValueOnce(claim('Stalled') as never)
      .mockResolvedValueOnce(claim('Healthy') as never);
    const worker = new TelegramDraftImportWorker({} as never, {
      registerRequestByContextId: jest.fn(),
      resolve: async () => ({ createManagedPost }),
    } as never);
    try {
      const first = worker.processNext();
      await jest.advanceTimersByTimeAsync(25_000);
      await expect(first).resolves.toBe(true);
      await expect(worker.processNext()).resolves.toBe(true);
      unblock();
      await jest.advanceTimersByTimeAsync(0);
      expect(checkpointDraftImportItem).toHaveBeenCalledTimes(1);
      expect(checkpointDraftImportItem).toHaveBeenCalledWith(
        {}, expect.anything(), { ref: 'Healthy', status: 'CREATED', postId: 'Healthy' },
      );
    } finally {
      unblock();
      worker.onApplicationShutdown();
      jest.useRealTimers();
    }
  });
});
