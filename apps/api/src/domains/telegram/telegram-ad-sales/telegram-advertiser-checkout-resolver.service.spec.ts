/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers and partial Prisma mocks are intentionally untyped. */
import { TelegramAdvertiserCheckoutResolverService } from './telegram-advertiser-checkout-resolver.service';

describe('TelegramAdvertiserCheckoutResolverService', () => {
  const advertiser = {
    id: 'advertiser-1',
    displayName: '@same_client',
    telegramUsername: 'same_client',
    companyName: null,
  };

  const setup = () => {
    const tx = {
      telegramAdvertiserContact: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      telegramAdvertiser: {
        findFirst: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn().mockResolvedValue(advertiser),
      },
    };
    const service = new TelegramAdvertiserCheckoutResolverService();
    return { service, tx };
  };

  it.each(['same_client', '@same_client', 'Same_Client', '@SAME_client'])(
    'reuses the same client for normalized handle %s',
    async (contact) => {
      const { service, tx } = setup();
      tx.telegramAdvertiserContact.findFirst.mockResolvedValue({ advertiser });
      await expect(
        service.resolve(
          tx as never,
          {
            advertiserName: contact,
            advertiserContact: contact,
            createAdvertiser: true,
          },
          {
            workspaceId: 'workspace-1',
            userId: 'user-1',
            ownerMemberId: null,
            selected: null,
          },
        ),
      ).resolves.toEqual(advertiser);
      expect(tx.telegramAdvertiserContact.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ normalizedValue: 'same_client' }),
        }),
      );
      expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
    },
  );

  it('creates a normalized Telegram contact for a first-time client', async () => {
    const { service, tx } = setup();
    tx.telegramAdvertiserContact.findFirst.mockResolvedValue(null);
    tx.telegramAdvertiser.findFirst.mockResolvedValue(null);
    await service.resolve(
      tx as never,
      {
        advertiserName: 'same_client',
        advertiserContact: 'same_client',
        createAdvertiser: true,
      },
      {
        workspaceId: 'workspace-1',
        userId: 'user-1',
        ownerMemberId: 'member-1',
        selected: null,
      },
    );
    expect(tx.telegramAdvertiser.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ telegramUsername: 'same_client' }),
      }),
    );
    expect(tx.telegramAdvertiserContact.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        advertiserId: 'advertiser-1',
        normalizedValue: 'same_client',
      }),
    });
  });

  it('reuses a client by normalized phone number when no Telegram username exists', async () => {
    const { service, tx } = setup();
    tx.telegramAdvertiserContact.findFirst.mockResolvedValue({ advertiser });

    await expect(
      service.resolve(
        tx as never,
        {
          advertiserName: 'Phone-only client',
          advertiserContact: '+380 (66) 123-45-67',
          createAdvertiser: true,
        },
        {
          workspaceId: 'workspace-1',
          userId: 'user-1',
          ownerMemberId: null,
          selected: null,
        },
      ),
    ).resolves.toEqual(advertiser);

    expect(tx.telegramAdvertiserContact.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          type: 'PHONE',
          normalizedValue: '+380661234567',
        }),
      }),
    );
    expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
  });

  it('reuses the largest existing card when only the display-name casing differs', async () => {
    const { service, tx } = setup();
    const established = { ...advertiser, id: 'advertiser-established' };
    tx.telegramAdvertiser.findFirst.mockResolvedValue(established);
    tx.telegramAdvertiser.findUniqueOrThrow.mockResolvedValue(established);

    await expect(
      service.resolve(
        tx as never,
        {
          advertiserName: 'OnTheWay | Agency Owner',
          createAdvertiser: true,
        },
        {
          workspaceId: 'workspace-1',
          userId: 'user-1',
          ownerMemberId: null,
          selected: null,
        },
      ),
    ).resolves.toEqual(established);

    expect(tx.telegramAdvertiser.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            {
              displayName: {
                equals: 'OnTheWay | Agency Owner',
                mode: 'insensitive',
              },
            },
          ]),
        }),
        orderBy: [
          { totalSalesCount: 'desc' },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
      }),
    );
    expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
  });

  it('rejects an invalid explicit Telegram username', async () => {
    const { service, tx } = setup();
    await expect(
      service.resolve(
        tx as never,
        {
          advertiserName: 'bad name',
          advertiserTelegram: '@bad name',
          advertiserContact: '@bad name',
          createAdvertiser: true,
        },
        {
          workspaceId: 'workspace-1',
          userId: 'user-1',
          ownerMemberId: null,
          selected: null,
        },
      ),
    ).rejects.toThrow(
      'Telegram username must contain 5-32 letters, numbers, or underscores',
    );
    expect(tx.telegramAdvertiser.create).not.toHaveBeenCalled();
  });
});
