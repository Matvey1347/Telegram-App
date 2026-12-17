import { ForbiddenException } from '@nestjs/common';
import { PromosController } from './promos.controller';

describe('PromosController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      setArchived: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue({}),
      findAll: jest.fn().mockResolvedValue([]),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return {
      controller: new PromosController(service as never, authorization as never),
      service,
    };
  };

  it('investor (view only) cannot change promos but can read', async () => {
    const { controller, service } = setup(['advertising.view']);
    const d = {} as never;
    await expect(controller.create(user, d)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.update(user, 'p1', d)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.archive(user, 'p1', true)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(controller.remove(user, 'p1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
    await controller.findAll(user, {} as never);
    expect(service.findAll).toHaveBeenCalled();
  });

  it('seller grants allow writes', async () => {
    const { controller, service } = setup([
      'advertising.create', 'advertising.editAny', 'advertising.deleteAny',
    ]);
    await controller.create(user, {} as never);
    await controller.update(user, 'p1', {} as never);
    await controller.archive(user, 'p1', true);
    await controller.remove(user, 'p1');
    expect(service.remove).toHaveBeenCalled();
  });
});
