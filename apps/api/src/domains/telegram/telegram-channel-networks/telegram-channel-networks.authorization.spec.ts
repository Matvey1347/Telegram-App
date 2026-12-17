import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelNetworksController } from './telegram-channel-networks.controller';

describe('TelegramChannelNetworksController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({ id: 'n1' }),
      update: jest.fn().mockResolvedValue({ id: 'n1' }),
      remove: jest.fn().mockResolvedValue({ ok: true }),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    const controller = new TelegramChannelNetworksController(
      service as never,
      {} as never,
      authorization as never,
    );
    return { controller, service };
  };

  it('investor (view only) cannot create, update or delete a network', async () => {
    const { controller, service } = setup(['channels.view']);
    await expect(controller.create(user, {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update(user, 'n1', {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove(user, 'n1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
  });

  it('allows writes with the matching permissions', async () => {
    const { controller, service } = setup([
      'channels.create',
      'channels.editAny',
      'channels.deleteAny',
    ]);
    await controller.create(user, {} as never);
    await controller.update(user, 'n1', {} as never);
    await controller.remove(user, 'n1');
    expect(service.create).toHaveBeenCalled();
    expect(service.update).toHaveBeenCalled();
    expect(service.remove).toHaveBeenCalled();
  });
});
