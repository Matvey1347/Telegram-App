import { ForbiddenException } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import {
  effectiveWorkspacePermissionKeys,
  WORKSPACE_ROLE_PRESETS,
} from '@telegram-system/shared';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';
import { TelegramMissingFutureRecoveryController } from './telegram-missing-future-recovery.controller';
import { TelegramPostBatchesController } from './telegram-post-batches.controller';
import { TelegramProductionRecoveryTransportController } from './telegram-production-recovery-transport.controller';

const user = { sub: 'user-1', email: 'user@example.test' };

it('denies recovery to users without posts.schedule before reading Telegram', async () => {
  const support = { recover: jest.fn() };
  const controller = new TelegramMissingFutureRecoveryController(
    support as never,
    authorization([]) as never,
  );
  await expect(
    controller.recover(user, 'channel', 'post'),
  ).rejects.toBeInstanceOf(ForbiddenException);
  expect(support.recover).not.toHaveBeenCalled();
});

it('allows a scheduler to recover only the selected post', async () => {
  const service = { recover: jest.fn().mockResolvedValue(undefined) };
  const controller = new TelegramMissingFutureRecoveryController(
    service as never,
    authorization(['posts.schedule']) as never,
  );
  await expect(controller.recover(user, 'channel', 'post')).resolves.toEqual({
    ok: true,
  });
  expect(service.recover).toHaveBeenCalledWith('user-1', 'channel', 'post');
});

/** Authorization double: grants only the listed permission keys. */
function authorization(granted: string[]) {
  return {
    require: jest.fn((_userId: string, key: string) =>
      granted.includes(key)
        ? Promise.resolve({})
        : Promise.reject(
            new ForbiddenException(`Missing workspace permission: ${key}`),
          ),
    ),
  };
}

function batches(granted: string[]) {
  const command = {
    createAndDispatch: jest.fn().mockResolvedValue({ ok: true }),
    dispatch: jest.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new TelegramPostBatchesController(
    {} as never,
    {} as never,
    command as never,
    authorization(granted) as never,
  );
  return { controller, command };
}

describe('telegram publication routes: posts.publish', () => {
  it('denies POST /dispatch to a member with posts.create but no posts.publish', async () => {
    const { controller, command } = batches(['posts.create', 'posts.editAny']);
    await expect(
      controller.createAndDispatch(user, {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(command.createAndDispatch).not.toHaveBeenCalled();
  });

  it('denies POST /:id/dispatch to a member with posts.editAny but no posts.publish', async () => {
    const { controller, command } = batches(['posts.create', 'posts.editAny']);
    await expect(
      controller.dispatch(user, 'batch-1', { expectedVersion: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(command.dispatch).not.toHaveBeenCalled();
  });

  it('lets a member with posts.publish dispatch both routes', async () => {
    const { controller, command } = batches(['posts.publish']);
    await controller.createAndDispatch(user, {} as never);
    await controller.dispatch(user, 'batch-1', { expectedVersion: 1 });
    expect(command.createAndDispatch).toHaveBeenCalledTimes(1);
    expect(command.dispatch).toHaveBeenCalledWith('user-1', 'batch-1', 1);
  });
});

describe('telegram publication routes: DENY role on posts.publish', () => {
  it('a DENYLIST role that denies posts.publish keeps posts.create but gets 403 on both dispatches', async () => {
    const granted = effectiveWorkspacePermissionKeys({
      mode: 'DENYLIST',
      permissionKeys: ['posts.publish'],
    });
    // The keys are real registry keys, so the DENY below is not vacuous.
    expect(
      effectiveWorkspacePermissionKeys({
        mode: 'DENYLIST',
        permissionKeys: [],
      }),
    ).toEqual(expect.arrayContaining(['posts.publish', 'posts.schedule']));
    expect(granted).toContain('posts.create');
    expect(granted).not.toContain('posts.publish');
    const { controller, command } = batches(granted);
    await expect(
      controller.createAndDispatch(user, {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.dispatch(user, 'batch-1', { expectedVersion: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(command.createAndDispatch).not.toHaveBeenCalled();
    expect(command.dispatch).not.toHaveBeenCalled();
  });
});

describe('telegram publication routes: reset-scheduled-to-drafts', () => {
  function recovery(granted: string[]) {
    const scheduledReset = {
      resetChannelScheduledPosts: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new TelegramManagedPostRecoveryController(
      scheduledReset as never,
      {} as never,
      {} as never,
      authorization(granted) as never,
    );
    return { controller, scheduledReset };
  }

  it.each([
    ['a member without posts.schedule', ['posts.create']],
    [
      'a seller, who schedules only promotions',
      WORKSPACE_ROLE_PRESETS.find(({ id }) => id === 'seller')!.permissionKeys,
    ],
  ])('denies %s', async (_, granted) => {
    const { controller, scheduledReset } = recovery([...granted]);
    await expect(
      controller.resetScheduledToDrafts(user, 'channel-1', {
        postIds: ['p1'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(scheduledReset.resetChannelScheduledPosts).not.toHaveBeenCalled();
  });

  it('lets a member with posts.schedule reset', async () => {
    const { controller, scheduledReset } = recovery(['posts.schedule']);
    await controller.resetScheduledToDrafts(user, 'channel-1', {
      postIds: ['p1'],
    });
    expect(scheduledReset.resetChannelScheduledPosts).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      ['p1'],
    );
  });
});

describe('telegram publication routes: recovery-transport owner role', () => {
  function transport(role: WorkspaceRole) {
    const service = { execute: jest.fn().mockResolvedValue({ profile: 1 }) };
    const workspace = {
      requireWorkspaceRole: jest.fn(
        (_userId: string, roles: WorkspaceRole[]) =>
          roles.includes(role)
            ? Promise.resolve({ workspaceId: 'workspace-1', role })
            : Promise.reject(
                new ForbiddenException('Insufficient workspace role'),
              ),
      ),
    };
    const controller = new TelegramProductionRecoveryTransportController(
      service as never,
      {} as never,
      {} as never,
      workspace as never,
    );
    return { controller, service };
  }

  const request = { once: jest.fn(), removeListener: jest.fn() } as never;
  const response = { once: jest.fn(), removeListener: jest.fn() } as never;

  it.each([WorkspaceRole.admin, WorkspaceRole.member])(
    'denies %s reading the MTProto profile, queue and history',
    async (role) => {
      const { controller, service } = transport(role);
      await expect(
        controller.execute(
          user,
          'channel-1',
          { operation: 'profile' } as never,
          request,
          response,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(service.execute).not.toHaveBeenCalled();
    },
  );

  it('lets the workspace owner through', async () => {
    const { controller, service } = transport(WorkspaceRole.owner);
    await expect(
      controller.execute(
        user,
        'channel-1',
        { operation: 'profile' } as never,
        request,
        response,
      ),
    ).resolves.toEqual({ result: { profile: 1 } });
    expect(service.execute).toHaveBeenCalledTimes(1);
  });
});
