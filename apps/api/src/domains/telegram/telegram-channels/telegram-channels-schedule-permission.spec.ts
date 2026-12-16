import { ForbiddenException } from '@nestjs/common';
import { hasWorkspacePermission } from '@telegram-system/shared';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';

type Access = { isOwner: boolean; permissionKeys: string[] };
const owner: Access = { isOwner: true, permissionKeys: [] };
const allowed: Access = { isOwner: false, permissionKeys: ['posts.schedule'] };
const restricted: Access = {
  isOwner: false,
  permissionKeys: ['posts.publish'],
};
const user = { sub: 'user-1' } as never;

// Same evaluator the real WorkspaceAuthorizationService uses.
const authFor = (access: Access) => ({
  require: jest.fn(async (_id: string, key: string) => {
    if (!hasWorkspacePermission(access, key)) {
      throw new ForbiddenException(`Missing workspace permission: ${key}`);
    }
  }),
});
const streamStub = () => ({
  stream: jest.fn(async (_res: unknown, opts: any) => opts.action(jest.fn())),
});

function channels(access: Access) {
  const service = {
    scheduleManagedPost: jest.fn().mockResolvedValue({ ok: true }),
    scheduleManagedPostsBatch: jest.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new TelegramChannelsController(
    service as never,
    streamStub() as never,
    {} as never,
    authFor(access) as never,
  );
  return { controller, service };
}

const dto = {} as never;
const res = {} as never;
const channelCalls: Array<
  [
    string,
    (c: TelegramChannelsController) => Promise<unknown>,
    'single' | 'batch',
  ]
> = [
  ['schedule', (c) => c.scheduleManagedPost(user, 'c1', 'p1', dto), 'single'],
  [
    'schedule-stream',
    (c) => c.scheduleManagedPostStream(user, 'c1', 'p1', dto, res),
    'single',
  ],
  [
    'schedule-batch',
    (c) => c.scheduleManagedPostsBatch(user, 'c1', dto),
    'batch',
  ],
  [
    'schedule-batch-stream',
    (c) => c.scheduleManagedPostsBatchStream(user, 'c1', dto, res),
    'batch',
  ],
];

describe('managed post scheduling requires posts.schedule', () => {
  it.each(channelCalls)(
    '%s denies a role without it',
    async (_n, call, kind) => {
      const { controller, service } = channels(restricted);
      await expect(call(controller)).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.scheduleManagedPost).not.toHaveBeenCalled();
      expect(service.scheduleManagedPostsBatch).not.toHaveBeenCalled();
      expect(kind).toBeDefined();
    },
  );

  it.each(channelCalls)(
    '%s allows owner and allowed role',
    async (_n, call, kind) => {
      for (const access of [owner, allowed]) {
        const { controller, service } = channels(access);
        await call(controller);
        const fn =
          kind === 'single'
            ? service.scheduleManagedPost
            : service.scheduleManagedPostsBatch;
        expect(fn).toHaveBeenCalledTimes(1);
      }
    },
  );

  it('rejects a role from another workspace with no grants', async () => {
    const { controller, service } = channels({
      isOwner: false,
      permissionKeys: [],
    });
    await expect(
      controller.scheduleManagedPost(user, 'foreign', 'p1', dto),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.scheduleManagedPost).not.toHaveBeenCalled();
  });
});

describe('group sequence and reschedule-all require the right permission', () => {
  const groups = (access: Access) => {
    const service = {
      schedulePostGroupSequence: jest.fn().mockResolvedValue({}),
      publishPostGroup: jest.fn().mockResolvedValue({}),
    };
    return {
      service,
      controller: new TelegramChannelPostGroupsController(
        service as never,
        streamStub() as never,
        authFor(access) as never,
      ),
    };
  };
  const recovery = (access: Access) => {
    const reset = {
      rescheduleChannelScheduledPosts: jest.fn().mockResolvedValue({}),
    };
    return {
      reset,
      controller: new TelegramManagedPostRecoveryController(
        reset as never,
        streamStub() as never,
        {} as never,
        authFor(access) as never,
      ),
    };
  };

  it('schedule-sequence and its stream', async () => {
    const denied = groups(restricted);
    await expect(
      denied.controller.schedulePostGroupSequence(user, 'g1', dto),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      denied.controller.schedulePostGroupSequenceStream(user, 'g1', dto, res),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.service.schedulePostGroupSequence).not.toHaveBeenCalled();
    const ok = groups(allowed);
    await ok.controller.schedulePostGroupSequence(user, 'g1', dto);
    await ok.controller.schedulePostGroupSequenceStream(user, 'g1', dto, res);
    expect(ok.service.schedulePostGroupSequence).toHaveBeenCalledTimes(2);
  });

  it('publish-all needs posts.publish', async () => {
    const denied = groups(allowed);
    await expect(
      denied.controller.publishPostGroup(user, 'g1', dto),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const ok = groups(owner);
    await ok.controller.publishPostGroup(user, 'g1', dto);
    expect(ok.service.publishPostGroup).toHaveBeenCalledTimes(1);
  });

  it('reschedule-all and its stream', async () => {
    const denied = recovery(restricted);
    await expect(
      denied.controller.rescheduleAll(user, 'c1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      denied.controller.rescheduleAllStream(user, 'c1', {} as never, res),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.reset.rescheduleChannelScheduledPosts).not.toHaveBeenCalled();
    const ok = recovery(allowed);
    await ok.controller.rescheduleAll(user, 'c1');
    await ok.controller.rescheduleAllStream(user, 'c1', {} as never, res);
    expect(ok.reset.rescheduleChannelScheduledPosts).toHaveBeenCalledTimes(2);
  });
});
