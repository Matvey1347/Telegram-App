import { ForbiddenException } from '@nestjs/common';
import { WorkspaceCreativesController } from './workspace-creatives.controller';

describe('WorkspaceCreativesController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const service = new Proxy(
      {},
      { get: () => jest.fn().mockResolvedValue({ ok: true }) },
    );
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return new WorkspaceCreativesController(
      service as never,
      authorization as never,
    );
  };

  it('investor (view only) cannot create or delete creatives but can read and comment', async () => {
    const c = setup(['advertising.view']);
    await expect(c.create(user, 'w', d)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(c.remove(user, 'w', 'id')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      Promise.resolve(c.addComment(user, 'w', 'id', { text: 'x' } as never)),
    ).resolves.toBeDefined();
    await expect(
      Promise.resolve(c.get(user, 'w', 'id')),
    ).resolves.toBeDefined();
  });

  it('create and delete require their own keys', async () => {
    await expect(
      setup(['advertising.create']).create(user, 'w', d),
    ).resolves.toBeDefined();
    await expect(
      setup(['advertising.create']).remove(user, 'w', 'id'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup(['advertising.deleteAny']).remove(user, 'w', 'id'),
    ).resolves.toBeUndefined();
    await expect(
      setup(['advertising.deleteAny']).create(user, 'w', d),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
