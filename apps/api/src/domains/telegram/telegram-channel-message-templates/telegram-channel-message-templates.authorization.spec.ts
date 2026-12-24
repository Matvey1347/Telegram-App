import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelMessageTemplatesController } from './telegram-channel-message-templates.controller';

describe('TelegramChannelMessageTemplatesController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue({}),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    const controller = new TelegramChannelMessageTemplatesController(
      service as never,
      authorization as never,
    );
    return { controller, service };
  };

  it('view-only member cannot write templates', async () => {
    const { controller, service } = setup(['posts.view']);
    await expect(controller.create(user, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update(user, 't1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove(user, 't1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('content manager permissions allow writes', async () => {
    const { controller, service } = setup(['posts.create', 'posts.editAny', 'posts.deleteAny']);
    await controller.create(user, {} as never);
    await controller.update(user, 't1', {} as never);
    await controller.remove(user, 't1');
    expect(service.remove).toHaveBeenCalled();
  });
});
