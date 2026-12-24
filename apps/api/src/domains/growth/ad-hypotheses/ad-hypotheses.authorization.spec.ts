import { ForbiddenException } from '@nestjs/common';
import { AdHypothesesController } from './ad-hypotheses.controller';

describe('AdHypothesesController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const stub = () =>
      new Proxy({}, { get: () => jest.fn().mockResolvedValue({ ok: true }) });
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return new AdHypothesesController(
      stub() as never,
      stub() as never,
      authorization as never,
    );
  };
  const cases: Array<
    [string, (c: AdHypothesesController) => Promise<unknown>]
  > = [
    ['advertising.create', async (c) => c.create(user, d)],
    ['advertising.editAny', async (c) => c.update(user, 'h', d)],
    [
      'advertising.editAny',
      async (c) => c.updateCampaignAnalyticsInput(user, 'h', d),
    ],
    ['advertising.deleteAny', async (c) => c.remove(user, 'h')],
  ];

  it('investor (view only) cannot write but can read', async () => {
    const c = setup(['advertising.view']);
    for (const [, call] of cases)
      await expect(call(c)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(Promise.resolve(c.list(user, d))).resolves.toBeDefined();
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
