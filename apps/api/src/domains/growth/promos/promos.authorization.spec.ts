import { ForbiddenException } from '@nestjs/common';
import { PromosController } from './promos.controller';

describe('PromosController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const setup = (granted: string[]) => {
    const service = {
      create: jest.fn().mockResolvedValue({}),
      createLeadType: jest.fn().mockResolvedValue({}),
      updateLeadType: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      setArchived: jest.fn().mockResolvedValue({}),
      remove: jest.fn().mockResolvedValue({}),
      findAll: jest.fn().mockResolvedValue([]),
      uploadPromoImage: jest.fn().mockResolvedValue('url'),
    };
    const authorization = {
      require: jest.fn((_u: string, key: string) =>
        granted.includes(key)
          ? Promise.resolve()
          : Promise.reject(new ForbiddenException(key)),
      ),
    };
    return {
      controller: new PromosController(
        service as never,
        authorization as never,
      ),
      service,
    };
  };

  it('investor (view only) cannot change promos but can read', async () => {
    const { controller, service } = setup(['advertising.view']);
    const d = {} as never;
    await expect(controller.create(user, d)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.createLeadType(user, d)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.update(user, 'p1', d)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.archive(user, 'p1', true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(controller.remove(user, 'p1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      controller.uploadImage(user, {} as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.uploadPromoImage).not.toHaveBeenCalled();
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
    await controller.findAll(user, {});
    expect(service.findAll).toHaveBeenCalled();
  });

  it('seller grants allow writes', async () => {
    const { controller, service } = setup([
      'advertising.create',
      'advertising.editAny',
      'advertising.deleteAny',
    ]);
    await controller.create(user, {} as never);
    await controller.update(user, 'p1', {});
    await controller.archive(user, 'p1', true);
    await controller.remove(user, 'p1');
    expect(service.remove).toHaveBeenCalled();
  });

  it('each endpoint requires its own permission key', async () => {
    const d = {} as never;
    const cases: Array<[string, (c: PromosController) => Promise<unknown>]> = [
      ['advertising.create', (c) => c.create(user, d)],
      ['advertising.create', (c) => c.createLeadType(user, d)],
      ['advertising.create', (c) => c.uploadImage(user, {} as never)],
      ['advertising.editAny', (c) => c.update(user, 'p1', d)],
      ['advertising.editAny', (c) => c.updateLeadType(user, d)],
      ['advertising.editAny', (c) => c.archive(user, 'p1', true)],
      ['advertising.deleteAny', (c) => c.remove(user, 'p1')],
    ];
    for (const [key, call] of cases) {
      const { controller } = setup([key]);
      await expect(call(controller)).resolves.not.toBeUndefined();
      const others = setup(
        [
          'advertising.create',
          'advertising.editAny',
          'advertising.deleteAny',
        ].filter((k) => k !== key),
      );
      await expect(call(others.controller)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });
});
