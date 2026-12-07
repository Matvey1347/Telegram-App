import type { ScheduledTaskLockService } from '../../operations/scheduled-tasks/scheduled-task-lock.service';
import { TelegramCrmRuntimeLeaseService } from './telegram-crm-runtime-lease.service';

describe('TelegramCrmRuntimeLeaseService', () => {
  afterEach(() => jest.useRealTimers());

  it('renews a held lease and releases it during a clean shutdown', async () => {
    jest.useFakeTimers();
    const locks = {
      acquire: jest.fn().mockResolvedValue(true),
      renew: jest.fn().mockResolvedValue({ count: 1 }),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);

    await expect(service.acquire()).resolves.toBe(true);
    await expect(service.acquire()).resolves.toBe(true);
    expect(locks.acquire).toHaveBeenCalledTimes(1);
    const onLost = jest.fn();
    service.startRenewing(onLost);
    await jest.advanceTimersByTimeAsync(30_000);

    expect(locks.renew).toHaveBeenCalledTimes(1);
    expect(onLost).not.toHaveBeenCalled();
    await service.release();
    expect(locks.release).toHaveBeenCalledTimes(1);
  });

  it('stops renewing and signals the manager when ownership is lost', async () => {
    jest.useFakeTimers();
    const locks = {
      acquire: jest.fn().mockResolvedValue(true),
      renew: jest.fn().mockResolvedValue({ count: 0 }),
      release: jest.fn(),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    await service.acquire();
    const onLost = jest.fn();
    service.startRenewing(onLost);

    await jest.advanceTimersByTimeAsync(30_000);
    await Promise.resolve();

    expect(onLost).toHaveBeenCalledTimes(1);
    await service.release();
    expect(locks.release).not.toHaveBeenCalled();
  });
  it('coalesces concurrent acquisition without losing the acquired ownership', async () => {
    let resolveAcquire!: (value: boolean) => void;
    const locks = {
      acquire: jest
        .fn<Promise<boolean>, Parameters<ScheduledTaskLockService['acquire']>>()
        .mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              resolveAcquire = resolve;
            }),
        )
        .mockResolvedValue(false),
      renew: jest.fn().mockResolvedValue({ count: 1 }),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    const first = service.acquire();
    const second = service.acquire();
    resolveAcquire(true);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(locks.acquire).toHaveBeenCalledTimes(1);
    await service.release();
    expect(locks.release).toHaveBeenCalledWith(
      'telegram-crm-runtime',
      locks.acquire.mock.calls[0][0].ownerId,
    );
  });

  it('ignores a delayed failed renewal after release and reacquisition', async () => {
    jest.useFakeTimers();
    let resolveRenew!: (value: { count: number }) => void;
    const locks = {
      acquire: jest
        .fn<Promise<boolean>, Parameters<ScheduledTaskLockService['acquire']>>()
        .mockResolvedValue(true),
      renew: jest
        .fn<
          Promise<{ count: number }>,
          Parameters<ScheduledTaskLockService['renew']>
        >()
        .mockImplementationOnce(
          () =>
            new Promise<{ count: number }>((resolve) => {
              resolveRenew = resolve;
            }),
        )
        .mockResolvedValue({ count: 1 }),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    await service.acquire();
    const oldLost = jest.fn();
    service.startRenewing(oldLost);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(locks.renew).toHaveBeenCalledTimes(1);
    await service.release();
    await service.acquire();
    const currentLost = jest.fn();
    service.startRenewing(currentLost);
    expect(locks.acquire.mock.calls[0][0].ownerId).not.toBe(
      locks.acquire.mock.calls[1][0].ownerId,
    );
    resolveRenew({ count: 0 });
    await jest.advanceTimersByTimeAsync(30_000);
    expect(oldLost).not.toHaveBeenCalled();
    expect(currentLost).not.toHaveBeenCalled();
    expect(locks.renew).toHaveBeenCalledTimes(2);
    expect(locks.renew.mock.calls[1][1]).toBe(
      locks.acquire.mock.calls[1][0].ownerId,
    );
    await service.release();
  });

  it('releases a pending acquisition and refuses ownership during release', async () => {
    let resolveAcquire!: (value: boolean) => void;
    const locks = {
      acquire: jest
        .fn<Promise<boolean>, Parameters<ScheduledTaskLockService['acquire']>>()
        .mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              resolveAcquire = resolve;
            }),
        )
        .mockResolvedValue(true),
      renew: jest.fn(),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    const pending = service.acquire();
    const releasing = service.release();
    await expect(service.acquire()).resolves.toBe(false);
    resolveAcquire(true);
    await expect(pending).resolves.toBe(false);
    await releasing;
    expect(locks.release).toHaveBeenCalledWith(
      'telegram-crm-runtime',
      locks.acquire.mock.calls[0][0].ownerId,
    );
    await expect(service.acquire()).resolves.toBe(true);
    await service.release();
  });

  it('signals loss once on a PostgreSQL renewal failure', async () => {
    jest.useFakeTimers();
    const locks = {
      acquire: jest
        .fn<Promise<boolean>, Parameters<ScheduledTaskLockService['acquire']>>()
        .mockResolvedValue(true),
      renew: jest.fn().mockRejectedValue(new Error('database unavailable')),
      release: jest.fn(),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    await service.acquire();
    const onLost = jest.fn();
    service.startRenewing(onLost);
    await jest.advanceTimersByTimeAsync(90_000);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(locks.renew).toHaveBeenCalledTimes(1);
  });
  it('closes the local runtime on a stalled renewal without overlapping or releasing the database claim', async () => {
    jest.useFakeTimers();
    let resolveRenew!: (value: { count: number }) => void;
    const locks = {
      acquire: jest
        .fn<Promise<boolean>, Parameters<ScheduledTaskLockService['acquire']>>()
        .mockResolvedValue(true),
      renew: jest.fn(
        () =>
          new Promise<{ count: number }>((resolve) => {
            resolveRenew = resolve;
          }),
      ),
      release: jest.fn(),
    };
    const service = new TelegramCrmRuntimeLeaseService(locks as never);
    await service.acquire();
    const onLost = jest.fn();
    service.startRenewing(onLost);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(locks.renew).toHaveBeenCalledTimes(1);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(locks.release).not.toHaveBeenCalled();
    resolveRenew({ count: 1 });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(locks.renew).toHaveBeenCalledTimes(1);
  });
});
