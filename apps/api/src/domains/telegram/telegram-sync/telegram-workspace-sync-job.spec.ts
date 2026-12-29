import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramWorkspaceSyncAdmissionService } from './telegram-workspace-sync-admission.service';
import {
  TelegramWorkspaceSyncJob,
  type SyncAllChannelsPayload,
} from './telegram-workspace-sync-job';

const selection = {
  syncIncludePublicInfo: true,
  syncIncludeInviteLinks: false,
  syncIncludeHistoricalPosts: false,
  syncIncludePostMetrics: false,
  syncIncludeOlderPosts: false,
  syncIncludeChannelStats: false,
  syncIncludeManagedPosts: false,
  syncIncludeAudienceSnapshot: false,
};

/** A job row that keeps its payload, and a sync that fails where told to. */
function setup() {
  const failing = new Set<string>();
  const access = { can: jest.fn().mockResolvedValue(true) };
  const syncWorkspace = jest.fn(({ channelIds: [id] }) =>
    Promise.resolve({
      failures: failing.has(id) ? [{ reason: `${id} is not reachable` }] : [],
    }),
  );
  const row = {
    payload: {
      selection,
      channels: ['a', 'b', 'c'].map((id) => ({ id, title: `Channel ${id}` })),
    } as SyncAllChannelsPayload,
  };
  const completed: number[] = [];
  const job = new TelegramWorkspaceSyncJob(
    {} as never,
    {
      registerRequestByContextId: jest.fn(),
      resolve: () => Promise.resolve(access),
    } as never,
    { syncWorkspace } as never,
  );
  const run = (checkpoint = () => Promise.resolve()) =>
    job.run({
      job: {
        id: 'job-1',
        workspaceId: 'w1',
        actorUserId: 'u1',
        payload: structuredClone(row.payload),
      } as never,
      checkpoint,
      progress: ({ completed: done }) => {
        completed.push(done);
        return Promise.resolve();
      },
      keep: (payload) => {
        row.payload = structuredClone(payload) as SyncAllChannelsPayload;
      },
    });
  const read = () => syncWorkspace.mock.calls.map(([call]) => call.channelIds);
  return { run, row, failing, access, syncWorkspace, completed, read };
}

describe('TelegramWorkspaceSyncJob', () => {
  it('reads one channel after another with the requested sections', async () => {
    const h = setup();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual([['a'], ['b'], ['c']]);
    expect(h.syncWorkspace).toHaveBeenCalledWith({
      workspaceId: 'w1',
      actor: { type: 'MANUAL', userId: 'u1' },
      selection,
      channelIds: ['a'],
    });
    expect(h.completed).toEqual([0, 1, 2, 3]);
  });

  it('continues after a restart from the channel it stopped at', async () => {
    const h = setup();
    let steps = 2;
    const stopped = h.run(() =>
      steps-- > 0
        ? Promise.resolve()
        : Promise.reject(new WorkspaceJobStop('shutdown')),
    );
    await expect(stopped).rejects.toBeInstanceOf(WorkspaceJobStop);

    h.completed.length = 0;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual([['a'], ['b'], ['c']]);
    // The progress does not start over.
    expect(h.completed).toEqual([2, 3]);
  });

  it('names the channels that failed and retries only them', async () => {
    const h = setup();
    h.failing.add('b');
    await expect(h.run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'b',
          title: 'Channel b',
          channel: null,
          error: {
            code: 'TELEGRAM_CHANNEL_SYNC_FAILED',
            message: 'b is not reachable',
          },
          retryable: true,
        },
      ],
    });

    h.failing.clear();
    h.syncWorkspace.mockClear();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.read()).toEqual([['b']]);
  });

  it('goes on when one channel throws, and fails when none could be read', async () => {
    const h = setup();
    h.syncWorkspace.mockRejectedValue(new Error('no connection'));
    const result = await h.run();
    expect(result).toMatchObject({
      status: 'FAILED',
      errorCode: 'TELEGRAM_CHANNEL_SYNC_FAILED',
    });
    expect(h.read()).toHaveLength(3);
  });

  it('reads nothing for a member who lost the permission', async () => {
    const h = setup();
    h.access.can.mockResolvedValue(false);
    await expect(h.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'FORBIDDEN',
    });
    expect(h.syncWorkspace).not.toHaveBeenCalled();
  });
});

describe('TelegramWorkspaceSyncAdmissionService', () => {
  function admission(channels = [{ id: 'a', title: 'Channel a' }]) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job-1' } }),
    };
    const service = new TelegramWorkspaceSyncAdmissionService(
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      { manualSyncChannels: () => Promise.resolve(channels) } as never,
      jobs as never,
    );
    return { jobs, service };
  }

  it('accepts the channels of the workspace as one job', async () => {
    const { jobs, service } = admission();
    await service.admit('u1', selection, 'key-1');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        actorUserId: 'u1',
        kind: 'channels.sync_all',
        idempotencyKey: 'key-1',
        subject: { type: 'WORKSPACE_CHANNELS', id: 'w1', title: '' },
        payload: { selection, channels: [{ id: 'a', title: 'Channel a' }] },
        total: 1,
      }),
    );
  });

  it('answers a repeated request with the job it started', async () => {
    const { jobs, service } = admission([]);
    const replay = { job: { id: 'job-1' } };
    jobs.findReplay.mockResolvedValue(replay);
    await expect(service.admit('u1', selection, 'key-1')).resolves.toBe(replay);
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it.each([
    [
      'no section is selected',
      { ...selection, syncIncludePublicInfo: false },
      [{ id: 'a', title: 'Channel a' }],
      'TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED',
    ],
    [
      'there is no channel to read',
      selection,
      [],
      'TELEGRAM_CHANNEL_SYNC_NO_CHANNELS',
    ],
  ])('refuses when %s', async (_name, requested, channels, code) => {
    const { jobs, service } = admission(channels);
    await expect(service.admit('u1', requested, 'key-1')).rejects.toMatchObject(
      { response: { code } },
    );
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});
