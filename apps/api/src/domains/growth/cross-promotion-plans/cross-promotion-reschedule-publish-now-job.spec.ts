import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobRunContext } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceJobRegistry } from '../../operations/workspace-jobs/workspace-job-registry.service';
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

function register() {
  const store = {
    // A plan already cleaned: the job goes straight to creating posts.
    cleanupState: jest.fn().mockResolvedValue({
      status: 'DRAFT',
      revision: 1,
      placements: [],
      remotePostIds: [],
    }),
  };
  const scheduleJob = {
    placementStore: () => store,
    runFor: jest.fn().mockResolvedValue({ status: 'SUCCEEDED' }),
  };
  const registered = new Map<
    string,
    { run: (c: WorkspaceJobRunContext) => Promise<unknown> }
  >();
  const registry = {
    register: (entry: {
      kind: string;
      run: (c: WorkspaceJobRunContext) => Promise<unknown>;
    }) => registered.set(entry.kind, entry),
  } as unknown as WorkspaceJobRegistry;
  const moduleRef = {
    registerRequestByContextId: jest.fn(),
    resolve: jest.fn().mockResolvedValue({}),
  } as unknown as ModuleRef;
  const job = new CrossPromotionRescheduleJob(
    {} as never,
    registry,
    moduleRef,
    scheduleJob as never,
  );
  return { job, scheduleJob, registered };
}

describe('CrossPromotionRescheduleJob kinds', () => {
  it('continues into scheduling for the reschedule kind', async () => {
    const { job, scheduleJob, registered } = register();
    job.onModuleInit();
    // The ports are resolved per workspace; only the continuation matters.
    jest.spyOn(job, 'run').mockImplementation((_c, ports) =>
      ports.schedule(context),
    );

    await registered.get('cross_promotion.reschedule')?.run(context);

    expect(scheduleJob.runFor).toHaveBeenCalledWith(context, undefined);
  });

  it('continues into publishing at once for the publish-now kind', async () => {
    const { job, scheduleJob, registered } = register();
    job.onModuleInit();
    jest.spyOn(job, 'run').mockImplementation((_c, ports) =>
      ports.schedule(context),
    );

    await registered
      .get('cross_promotion.reschedule_publish_now')
      ?.run(context);

    expect(scheduleJob.runFor).toHaveBeenCalledWith(context, 'PUBLISH_NOW');
  });
});
