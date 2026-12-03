import { readComparisonSales } from './dashboard-comparison-sales';

describe('comparison sales', () => {
  it('counts distinct repeat clients and distinguishes mixed external placements from own-only deals', async () => {
    const from = new Date('2026-10-01'),
      to = new Date('2026-10-07T23:59:59.999Z');
    const placement = (price: number, own = true) => ({
      agreedPrice: price,
      currency: 'UAH',
      telegramChannel: { adminLinks: own ? [{ id: 'own' }] : [] },
    });
    const prisma = {
      telegramAdSale: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: '1',
            createdAt: from,
            advertiserId: 'repeat',
            externalChannelOwner: null,
            placements: [placement(100)],
          },
          {
            id: '2',
            createdAt: from,
            advertiserId: 'new',
            externalChannelOwner: null,
            placements: [placement(80), placement(120, false)],
          },
          {
            id: '3',
            createdAt: from,
            advertiserId: 'new',
            externalChannelOwner: null,
            placements: [placement(300)],
          },
        ]),
        groupBy: jest.fn().mockResolvedValue([{ advertiserId: 'repeat' }]),
      },
    };
    await expect(
      readComparisonSales(
        prisma as never,
        'workspace',
        { from, to },
        'UAH',
        {} as never,
        true,
      ),
    ).resolves.toEqual({
      sold: 3,
      internal: 2,
      external: 1,
      averageCheck: 200,
      repeatClients: 2,
    });
    expect(prisma.telegramAdSale.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace',
          createdAt: { lt: from },
        }),
      }),
    );
  });
});
