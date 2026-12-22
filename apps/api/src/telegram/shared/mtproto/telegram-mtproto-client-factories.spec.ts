import { createTelegramMtprotoAccounts } from './telegram-mtproto-client-factories';
import { TelegramMtprotoClient } from './telegram-mtproto.client';

describe('createTelegramMtprotoAccounts', () => {
  it('resolves client methods at call time and reads the profile itself', async () => {
    const client = new TelegramMtprotoClient();
    const toJsonSafe = jest.fn();
    const getAccountProfileFromClient = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7' });
    const accounts = createTelegramMtprotoAccounts(client, {
      getAccountProfileFromClient,
      profilePhotoDataUrl: jest.fn(),
      telegramMetadataTimeoutMs: 10_000,
      toJsonSafe,
    });
    const session = {};
    const createClient = jest
      .spyOn(client, 'createClient')
      .mockResolvedValue(session as never);
    const closeClient = jest.spyOn(client, 'closeClient').mockResolvedValue();

    await expect(
      accounts.getAccountProfile({
        apiId: '1',
        apiHash: 'hash',
        session: 'session',
      }),
    ).resolves.toEqual({ telegramUserId: '7' });

    expect(createClient).toHaveBeenCalledTimes(1);
    expect(getAccountProfileFromClient).toHaveBeenCalledWith(session);
    expect(closeClient).toHaveBeenCalledWith(session);
    expect(
      (accounts as unknown as { context: { toJsonSafe: unknown } }).context
        .toJsonSafe,
    ).toBe(toJsonSafe);
  });
});
