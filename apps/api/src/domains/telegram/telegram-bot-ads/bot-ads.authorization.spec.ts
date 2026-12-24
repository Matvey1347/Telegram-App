import { ForbiddenException } from '@nestjs/common';
import { BotAdsController } from './bot-ads.controller';

describe('BotAdsController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const ads = new Proxy(
      {},
      { get: () => jest.fn().mockResolvedValue({ ok: true }) },
    );
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return new BotAdsController(ads as never, authorization as never);
  };
  const calls: Array<(c: BotAdsController) => Promise<unknown>> = [
    async (c) => c.createPromo(user, 'b', d, d),
    async (c) => c.savePromo(user, 'b', d, 'p', d),
    async (c) => c.archivePromo(user, 'b', d, 'p', d),
    async (c) => c.createLink(user, 'b', d, d),
    async (c) => c.createPlacements(user, 'b', d, d),
    async (c) =>
      c.publish(user, 'b', d, 'id', { scheduledAt: undefined } as never),
  ];

  it('investor (view only) cannot write bot ads but can read', async () => {
    const c = setup(['bots.view']);
    for (const call of calls) {
      await expect(call(c)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(c.promos(user, 'b', {} as never)).resolves.toBeDefined();
  });

  it('bots.editAny allows every write', async () => {
    const c = setup(['bots.editAny']);
    for (const call of calls) await expect(call(c)).resolves.toBeDefined();
  });
});
