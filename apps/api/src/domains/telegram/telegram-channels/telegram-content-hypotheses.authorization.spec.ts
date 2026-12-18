import { ForbiddenException } from '@nestjs/common';
import { TelegramContentHypothesesController } from './telegram-content-hypotheses.controller';

describe('TelegramContentHypothesesController write authorization', () => {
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
    return new TelegramContentHypothesesController(
      service as never,
      authorization as never,
    );
  };
  const cases: Array<
    [string, (c: TelegramContentHypothesesController) => Promise<unknown>]
  > = [
    ['posts.create', async (c) => c.create(user, 'c', d)],
    ['posts.editAny', async (c) => c.update(user, 'c', 'h', d)],
    ['posts.editAny', async (c) => c.setPost(user, 'c', 'p', d)],
    ['posts.deleteAny', async (c) => c.remove(user, 'c', 'h')],
  ];

  it('investor (view only) cannot write but can read', async () => {
    const c = setup(['posts.view']);
    for (const [, call] of cases)
      await expect(call(c)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(c.list(user, 'c')).resolves.toBeDefined();
  });

  it('each endpoint requires exactly its own permission key', async () => {
    const all = [...new Set(cases.map(([k]) => k))];
    for (const [key, call] of cases) {
      await expect(call(setup([key]))).resolves.toBeDefined();
      await expect(
        call(setup(all.filter((k) => k !== key))),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});
