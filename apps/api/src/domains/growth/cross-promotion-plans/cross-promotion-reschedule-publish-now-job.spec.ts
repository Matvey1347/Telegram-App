import type { ModuleRef } from '@nestjs/core';
import type {
  WorkspaceJobRegistry,
  WorkspaceJobRunContext,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionRescheduleJob } from './cross-promotion-reschedule-job';

const context = {
  job: {
    id: 'job-1',
    workspaceId: 'ws-1',
    actorUserId: 'user-1',
    subjectId: 'plan-1',
  },
  checkpoint: jest.fn(() => Promise.resolve()),
  progress: jest.fn(() => Promise.resolve()),
} as unknown as WorkspaceJobRunContext;

/** The real handler of each kind, with stand-ins for storage and Telegram. */
function world(deletionFailed = 0) {
  const calls: string[] = [];
  const store = {
    cleanupState: jest.fn().mockResolvedValue({
      status: 'RESCHEDULING',
      revision: 7,
      placements: [{ telegramChannelId: 'c1', managedPostId: 'live-post' }],
      remotePostIds: ['live-post'],
      inFlightPostIds: [],
    }),
    finishCleanup: jest.fn(() => {
      calls.push('finishCleanup');
      return Promise.resolve(true);
    }),
  };
  const scheduleJob = {
    placementStore: () => store,
    runFor: jest.fn((_c: unknown, mode?: string) => {
      calls.push(`schedule:${mode}`);
      return Promise.resolve({ status: 'SUCCEEDED' });
    }),
  };
  const remoteDeletion = {
    deletePublishedManagedPosts: jest.fn(() => {
      calls.push('deleteRemote');
      return Promise.resolve({ failed: deletionFailed, results: [] });
    }),
  };
  const providers = new Map<unknown, unknown>([
    [TelegramManagedPostRemoteDeletionService, remoteDeletion],
    [TelegramChannelsService, { deleteManagedPost: jest.fn() }],
  ]);
  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: (provider: unknown) => Promise.resolve(providers.get(provider)),
  } as unknown as ModuleRef;
  const handlers = new Map<
    string,
    { run: (c: WorkspaceJobRunContext) => Promise<unknown> }
  >();
  const registry = {
    register: (entry: {
      kind: string;
      run: (c: WorkspaceJobRunContext) => Promise<unknown>;
    }) => handlers.set(entry.kind, entry),
  } as unknown as WorkspaceJobRegistry;
  new CrossPromotionRescheduleJob(
    {} as never,
    registry,
    moduleRef,
    scheduleJob as never,
  ).onModuleInit();
  return { handlers, scheduleJob, calls };
}

describe('CrossPromotionRescheduleJob kinds', () => {
  it('removes the old posts, then publishes the new ones at once', async () => {
    const { handlers, calls } = world();

    await expect(
      handlers.get('cross_promotion.reschedule_publish_now')?.run(context),
    ).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual([
      'deleteRemote',
      'finishCleanup',
      'schedule:PUBLISH_NOW',
    ]);
  });

  it('publishes nothing while the old posts are not confirmed removed', async () => {
    const { handlers, scheduleJob } = world(1);

    await expect(
      handlers.get('cross_promotion.reschedule_publish_now')?.run(context),
    ).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'CROSS_PROMOTION_CLEANUP_FAILED',
    });

    expect(scheduleJob.runFor).not.toHaveBeenCalled();
  });

  it('keeps the reschedule kind on the scheduling mode', async () => {
    const { handlers, calls } = world();

    await handlers.get('cross_promotion.reschedule')?.run(context);

    expect(calls.at(-1)).toBe('schedule:undefined');
  });
});
