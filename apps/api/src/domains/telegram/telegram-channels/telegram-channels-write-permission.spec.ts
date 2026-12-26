import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelsController } from './telegram-channels.controller';

describe('TelegramChannelsController channel and post write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      archive: jest.fn().mockResolvedValue({}),
      restore: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue({}),
      createManagedPost: jest.fn().mockResolvedValue({}),
      updateManagedPost: jest.fn().mockResolvedValue({}),
      deleteManagedPost: jest.fn().mockResolvedValue({}),
      get deleteManagedPostForUser() { return this.deleteManagedPost; },
      importManagedPosts: jest.fn().mockResolvedValue({}),
      restoreManagedPostRevision: jest.fn().mockResolvedValue({}),
      reorderManagedPostSidebar: jest.fn().mockResolvedValue({}),
      moveManagedPost: jest.fn().mockResolvedValue({}),
      returnManagedPostToDraft: jest.fn().mockResolvedValue({}),
      get returnManagedPostToDraftForUser() { return this.returnManagedPostToDraft; },
      setManagedPostTelegramUrl: jest.fn().mockResolvedValue({}),
      deleteManagedPostsBatch: jest.fn().mockResolvedValue({}),
      syncManagedPosts: jest.fn().mockResolvedValue({}),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    const controller = new TelegramChannelsController(
      service as never,
      {} as never,
      {} as never,
      authorization as never,
    );
    return { controller, service };
  };

  it('investor (view only) cannot change channels or posts', async () => {
    const { controller, service } = setup(['channels.view', 'posts.view']);
    const denied = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(ForbiddenException);
    await denied(controller.create(user, d));
    await denied(controller.update(user, 'c1', d));
    await denied(controller.archive(user, 'c1'));
    await denied(controller.restore(user, 'c1'));
    await denied(controller.remove(user, 'c1'));
    await denied(controller.createManagedPost(user, 'c1', d));
    await denied(controller.updateManagedPost(user, 'c1', 'p1', d));
    await denied(controller.deleteManagedPost(user, 'c1', 'p1'));
    await denied(controller.deleteUnpublishedManagedPost(user, 'c1', 'p1'));
    await denied(controller.importManagedPosts(user, 'c1', d));
    await denied(controller.restoreManagedPostHistory(user, 'c1', 'p1', 'r1'));
    await denied(controller.reorderManagedPostSidebar(user, 'c1', d));
    await denied(controller.moveManagedPost(user, 'c1', 'p1', d));
    await denied(controller.returnManagedPostToDraft(user, 'c1', 'p1', d));
    await denied(controller.replaceScheduledPost(user, 'c1', 'p1', d, {} as never));
    await denied(controller.setManagedPostTelegramUrl(user, 'c1', 'p1', d));
    await denied(controller.deleteManagedPostsBatch(user, 'c1', d));
    await denied(controller.syncManagedPosts(user, 'c1'));
    await denied(controller.syncManagedPostsStream(user, 'c1', {} as never));
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it.each([['posts.schedule'], ['posts.editAny']])('%s alone does not replace a scheduled post', async (granted) => {
    const { controller } = setup([granted]);
    await expect(controller.replaceScheduledPost(user, 'c1', 'p1', d, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('content manager grants allow post and channel writes', async () => {
    const { controller, service } = setup([
      'channels.create', 'channels.editAny', 'channels.deleteAny',
      'posts.create', 'posts.editAny', 'posts.deleteAny',
    ]);
    await controller.create(user, d);
    await controller.update(user, 'c1', d);
    await controller.archive(user, 'c1');
    await controller.restore(user, 'c1');
    await controller.remove(user, 'c1');
    await controller.createManagedPost(user, 'c1', d);
    await controller.updateManagedPost(user, 'c1', 'p1', d);
    await controller.deleteManagedPost(user, 'c1', 'p1');
    await controller.importManagedPosts(user, 'c1', d);
    await controller.moveManagedPost(user, 'c1', 'p1', d);
    await controller.deleteManagedPostsBatch(user, 'c1', d);
    expect(service.importManagedPosts).toHaveBeenCalled();
    expect(service.moveManagedPost).toHaveBeenCalled();
    expect(service.deleteManagedPostsBatch).toHaveBeenCalled();
    expect(service.remove).toHaveBeenCalled();
    expect(service.deleteManagedPost).toHaveBeenCalled();
  });
});
