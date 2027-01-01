import { ForbiddenException } from '@nestjs/common';
import { TelegramAdvertiserChannelCreativesController } from './telegram-advertiser-channel-creatives.controller';

describe('TelegramAdvertiserChannelCreativesController', () => {
  const user = { sub: 'user-1' } as never;
  const creatives = {
    read: jest.fn().mockResolvedValue({ promoType: 'Скидки', used: [] }),
    setType: jest.fn().mockResolvedValue({ promoType: null, used: [] }),
  };
  const rights = {
    requireReadContact: jest.fn(),
    requireEditContact: jest.fn(),
  };
  const controller = new TelegramAdvertiserChannelCreativesController(
    creatives as never,
    rights as never,
  );
  const forbidden = new ForbiddenException();

  beforeEach(() => {
    jest.clearAllMocks();
    rights.requireReadContact.mockResolvedValue('workspace');
    rights.requireEditContact.mockResolvedValue('workspace');
  });

  it('tells a reader without the edit right that the type cannot be changed', async () => {
    rights.requireEditContact.mockRejectedValue(forbidden);
    await expect(controller.read(user, 'client', 'channel')).resolves.toEqual({
      promoType: 'Скидки',
      used: [],
      canEdit: false,
    });
    await expect(
      controller.setType(user, 'client', 'channel', { promoType: 'Еда' }),
    ).rejects.toBe(forbidden);
    expect(creatives.setType).not.toHaveBeenCalled();
  });

  it('reads nothing without the right to see the client, and never hides another failure', async () => {
    rights.requireReadContact.mockRejectedValueOnce(forbidden);
    await expect(controller.read(user, 'client', 'channel')).rejects.toBe(
      forbidden,
    );
    expect(creatives.read).not.toHaveBeenCalled();
    rights.requireEditContact.mockRejectedValueOnce(new Error('database'));
    await expect(controller.read(user, 'client', 'channel')).rejects.toThrow(
      'database',
    );
  });

  it('sets the type for an editor', async () => {
    await expect(
      controller.setType(user, 'client', 'channel', { promoType: null }),
    ).resolves.toEqual({ promoType: null, used: [], canEdit: true });
    expect(creatives.setType).toHaveBeenCalledWith(
      'user-1',
      'client',
      'channel',
      null,
    );
  });
});
