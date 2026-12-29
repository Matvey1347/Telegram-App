import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelSyncAdmissionService } from './telegram-channel-sync-admission.service';
import {
  TelegramChannelSyncJob,
  type SyncChannelPayload,
} from './telegram-channel-sync-job';

type Progress = (item: object, current: number, total: number) => Promise<void>;
type Scope = Record<string, boolean>;
const STEPS = {
  syncIncludePublicInfo: 'channel_info',
  syncIncludeInviteLinks: 'invite_links',
  syncIncludePostMetrics: 'post_metrics',
};

/** A sync that reads the chosen sections and fails where told to. */
function setup() {
  const failing = new Set<string>();
  const syncNow = jest.fn(
    async (_u: string, _c: string, dto: Scope, onProgress: Progress) => {
      const chosen = Object.entries(STEPS).filter(([section]) => dto[section]);
      for (const index of chosen.keys()) {
        await onProgress({}, index + 1, chosen.length + 1);
        await onProgress({}, index + 1, chosen.length + 1);
      }
      await onProgress({}, chosen.length + 1, chosen.length + 1);
      return {
        status: 'success',
        steps: chosen.map(([, step]) => ({
          step,
          status: failing.has(step) ? 'failed' : 'success',
          message: 'no answer',
        })),
        historical: { imported: 3, updated: 20 },
      };
    },
  );
  const sections = Object.keys(STEPS) as SyncChannelPayload['sections'];
  const row = {
    payload: {
      options: { postLimit: 75 },
      sections,
      left: sections,
    } as SyncChannelPayload,
  };
  const completed: number[] = [];
  const allowed = jest.fn().mockResolvedValue(true);
  const run = (checkpoint = () => Promise.resolve()) =>
    new TelegramChannelSyncJob({} as never, {} as never).run(
      {
        job: {
          id: 'job-1',
          workspaceId: 'w1',
          actorUserId: 'u1',
          subjectId: 'c1',
          payload: structuredClone(row.payload),
        } as never,
        checkpoint,
        progress: ({ completed: done }) => {
          completed.push(done);
          return Promise.resolve();
        },
        keep: (payload) => {
          row.payload = payload as SyncChannelPayload;
        },
      },
      { allowed, sync: { syncNow } as never },
    );
  return { run, row, failing, syncNow, completed, allowed };
}

describe('TelegramChannelSyncJob', () => {
  it('reads the requested sections and keeps what they brought', async () => {
    const h = setup();
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.syncNow).toHaveBeenCalledWith(
      'u1',
      'c1',
      expect.objectContaining({
        postLimit: 75,
        syncIncludePublicInfo: true,
        // Not what the channel has stored: only what was asked for.
        syncIncludeManagedPosts: false,
      }),
      expect.any(Function),
    );
    expect(h.completed).toEqual([0, 1, 2, 3]);
    expect(h.row.payload.outcome).toMatchObject({
      status: 'success',
      historical: { imported: 3, updated: 20 },
    });
  });

  it('names the sections that failed and retries only them', async () => {
    const h = setup();
    h.failing.add('invite_links');
    await expect(h.run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'invite_links',
          channel: null,
          error: { code: 'TELEGRAM_CHANNEL_SYNC_FAILED', message: 'no answer' },
          retryable: true,
        },
      ],
    });

    h.failing.clear();
    h.completed.length = 0;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.syncNow.mock.calls[1][2]).toMatchObject({
      syncIncludePublicInfo: false,
      syncIncludeInviteLinks: true,
      syncIncludePostMetrics: false,
    });
    expect(h.completed).toEqual([2, 3]);
  });

  it('answers again after a crash that came once everything was read', async () => {
    const h = setup();
    await h.run();
    const { outcome } = h.row.payload;
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.syncNow).toHaveBeenCalledTimes(1);
    expect(h.row.payload.outcome).toEqual(outcome);
    expect(h.completed.at(-1)).toBe(3);
  });

  it('never takes a place from the publications', () => {
    const register = jest.fn();
    new TelegramChannelSyncJob(
      { register } as never,
      {} as never,
    ).onModuleInit();
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'channels.sync', background: true }),
    );
  });

  it('stops before the next section and reads the channel again later', async () => {
    const h = setup();
    let steps = 1;
    const stopped = h.run(() =>
      steps-- > 0
        ? Promise.resolve()
        : Promise.reject(new WorkspaceJobStop('shutdown')),
    );
    await expect(stopped).rejects.toBeInstanceOf(WorkspaceJobStop);
    await expect(h.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(h.syncNow.mock.calls[1][2]).toMatchObject({
      syncIncludePublicInfo: true,
    });
  });

  it('fails when the channel cannot be read at all', async () => {
    const h = setup();
    h.syncNow.mockRejectedValue(new Error('no connection'));
    await expect(h.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'TELEGRAM_CHANNEL_SYNC_FAILED',
    });
  });

  it('reads nothing for a member who lost the permission', async () => {
    const h = setup();
    h.allowed.mockResolvedValue(false);
    await expect(h.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'FORBIDDEN',
    });
    expect(h.syncNow).not.toHaveBeenCalled();
  });
});

describe('TelegramChannelSyncAdmissionService', () => {
  function admission(selection: Scope, stored: object | null = null) {
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ job: { id: 'job-1' } }),
    };
    const findFirst = jest.fn().mockResolvedValue(stored);
    const service = new TelegramChannelSyncAdmissionService(
      { workspaceJob: { findFirst } } as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      { findOne: () => Promise.resolve({ title: 'One' }) } as never,
      { resolveSyncSelection: () => selection } as never,
      jobs as never,
    );
    return { jobs, service, findFirst };
  }

  it('does not hold the channel whose posts may be planned meanwhile', async () => {
    const { jobs, service } = admission({
      syncIncludePublicInfo: true,
      syncIncludeInviteLinks: false,
    });
    await service.admit('u1', 'c1', { postLimit: 75 }, 'key-1');
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'channels.sync',
        subject: { type: 'CHANNEL_SYNC', id: 'c1', title: 'One' },
        payload: {
          options: { postLimit: 75 },
          sections: ['syncIncludePublicInfo'],
          left: ['syncIncludePublicInfo'],
        },
        total: 1,
      }),
    );
  });

  it('refuses a sync of nothing', async () => {
    const { jobs, service } = admission({ syncIncludePublicInfo: false });
    await expect(service.admit('u1', 'c1', {}, 'key-1')).rejects.toMatchObject({
      response: { code: 'TELEGRAM_CHANNEL_SYNC_NOTHING_SELECTED' },
    });
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('tells what a finished sync of this workspace and channel brought', async () => {
    const outcome = { status: 'partial' };
    const { service, findFirst } = admission({}, { result: outcome });
    await expect(service.outcome('u1', 'c1', 'job-1')).resolves.toBe(outcome);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'job-1',
          workspaceId: 'w1',
          kind: 'channels.sync',
          subjectId: 'c1',
          finishedAt: { not: null },
        },
      }),
    );
    findFirst.mockResolvedValue({ result: {} });
    await expect(service.outcome('u1', 'c1', 'job-1')).resolves.toBeNull();
    findFirst.mockResolvedValue(null);
    await expect(service.outcome('u1', 'c1', 'job-1')).rejects.toMatchObject({
      status: 404,
    });
  });
});
