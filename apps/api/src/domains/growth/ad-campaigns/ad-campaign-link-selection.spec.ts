import { ensurePromosBelongToChannel } from './ad-campaign-link-selection';

function prismaReturning(promoIds: string[]) {
  return {
    promo: {
      findMany: jest.fn().mockResolvedValue(promoIds.map((id) => ({ id }))),
    },
  };
}

describe('ensurePromosBelongToChannel', () => {
  it('accepts promos of the channel and channel-less client promos', async () => {
    const prisma = prismaReturning(['own', 'client']);
    await expect(
      ensurePromosBelongToChannel(
        prisma as never,
        'workspace-1',
        ['own', 'client'],
        'channel-1',
      ),
    ).resolves.toBeUndefined();
    expect(prisma.promo.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['own', 'client'] },
        workspaceId: 'workspace-1',
        OR: [{ telegramChannelId: 'channel-1' }, { telegramChannelId: null }],
      },
      select: { id: true },
    });
  });

  it('rejects a promo of another channel', async () => {
    const prisma = prismaReturning(['own']);
    await expect(
      ensurePromosBelongToChannel(
        prisma as never,
        'workspace-1',
        ['own', 'foreign'],
        'channel-1',
      ),
    ).rejects.toThrow('do not belong to selected Telegram channel');
  });
});
