import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelsController } from './telegram-channels.controller';

describe('TelegramChannelsController publish authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (allowed: boolean) => {
    const service = {
      publishManagedPostNow: jest.fn().mockResolvedValue({ ok: true }),
    };
    const authorization = {
      require: jest.fn().mockImplementation(async () => {
        if (!allowed) throw new ForbiddenException('Missing posts.publish');
      }),
    };
    const stream = {
      stream: jest.fn(async (_res: unknown, opts: any) =>
        opts.action(jest.fn()),
      ),
    };
    const controller = new TelegramChannelsController(
      service as never,
      stream as never,
      {} as never,
      authorization as never,
    );
    return { controller, service, authorization };
  };

  it('denies publish-now without posts.publish and never publishes', async () => {
    const { controller, service, authorization } = setup(false);
    await expect(
      controller.publishManagedPost(user, 'c1', 'p1', {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(authorization.require).toHaveBeenCalledWith(
      'user-1',
      'posts.publish',
    );
    expect(service.publishManagedPostNow).not.toHaveBeenCalled();
  });

  it('denies the publish stream without posts.publish', async () => {
    const { controller, service } = setup(false);
    await expect(
      controller.publishManagedPostStream(
        user,
        'c1',
        'p1',
        {} as never,
        {} as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.publishManagedPostNow).not.toHaveBeenCalled();
  });

  it('publishes when posts.publish is granted', async () => {
    const { controller, service } = setup(true);
    await controller.publishManagedPost(user, 'c1', 'p1', {} as never);
    expect(service.publishManagedPostNow).toHaveBeenCalledWith(
      'user-1',
      'c1',
      'p1',
      {},
    );
  });
});
