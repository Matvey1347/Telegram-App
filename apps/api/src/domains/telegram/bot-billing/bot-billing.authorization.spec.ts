import { ForbiddenException } from '@nestjs/common';
import { BotBillingController } from './bot-billing.controller';

describe('BotBillingController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const billing = new Proxy(
      {},
      { get: () => jest.fn().mockResolvedValue({ ok: true }) },
    );
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return new BotBillingController(billing as never, authorization as never);
  };
  const cases: Array<[string, (c: BotBillingController) => Promise<unknown>]> =
    [
      [
        'bots.manageCredentials',
        async (c) => c.workspaceProvider(user, 'STRIPE', 'TEST', d),
      ],
      [
        'bots.manageCredentials',
        async (c) => c.removeWorkspaceProvider(user, 'STRIPE', 'TEST'),
      ],
      [
        'bots.manageCredentials',
        async (c) => c.botProvider(user, 'b', 'STRIPE', 'TEST', d),
      ],
      [
        'bots.manageCredentials',
        async (c) => c.useGlobalDefault(user, 'b', 'STRIPE', 'TEST'),
      ],
      ['bots.editAny', async (c) => c.createPlan(user, 'b', d)],
      ['bots.editAny', async (c) => c.addPrice(user, 'b', 'p', d)],
      ['bots.editAny', async (c) => c.priceVisibility(user, 'b', 'p', d)],
      ['bots.editAny', async (c) => c.grant(user, 'b', d)],
      ['bots.editAny', async (c) => c.revoke(user, 'b', 'g', d)],
      ['bots.editAny', async (c) => c.repairUser(user, 'b', 'u', d)],
      ['bots.editAny', async (c) => c.coupon(user, 'b', d)],
    ];

  it('investor (view only) cannot write billing but can read', async () => {
    const c = setup(['bots.view']);
    for (const [, call] of cases) {
      await expect(call(c)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(c.plans(user, 'b')).resolves.toBeDefined();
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
