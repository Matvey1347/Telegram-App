import {
  createTelegramMtprotoAccounts,
  createTelegramMtprotoInviteLinks,
} from './telegram-mtproto-client-factories';
import { TelegramMtprotoClient } from './telegram-mtproto.client';

describe('createTelegramMtprotoAccounts', () => {
  it('resolves client methods at call time and reads the profile itself', async () => {
    const client = new TelegramMtprotoClient();
    const getAccountProfileFromClient = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7' });
    const accounts = createTelegramMtprotoAccounts(client, {
      getAccountProfileFromClient,
      profilePhotoDataUrl: jest.fn(),
      telegramMetadataTimeoutMs: 10_000,
      toJsonSafe: jest.fn(),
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
  });

  it('keeps client overrides made after construction in the accounts wiring', () => {
    const client = new TelegramMtprotoClient();
    const { context } = (
      client as unknown as {
        accounts: { context: { toJsonSafe: (value: unknown) => unknown } };
      }
    ).accounts;
    jest
      .spyOn(client as never, 'toJsonSafe' as never)
      .mockReturnValue('overridden' as never);

    expect(context.toJsonSafe({})).toBe('overridden');
  });
});

describe('createTelegramMtprotoInviteLinks', () => {
  it('resolves client methods at call time and keeps private members', () => {
    const client = new TelegramMtprotoClient();
    const maxInviteLinkPages = 3;
    const inviteLinks = createTelegramMtprotoInviteLinks(client, {
      maxInviteLinkPages,
    } as unknown as Parameters<typeof createTelegramMtprotoInviteLinks>[1]);
    const { context } = inviteLinks as unknown as {
      context: {
        maxInviteLinkPages: number;
        toBigInt: (value: unknown) => bigint | null;
      };
    };
    jest.spyOn(client, 'toBigInt').mockReturnValue(BigInt(9));

    expect(context.toBigInt('1')).toBe(BigInt(9));
    expect(context.maxInviteLinkPages).toBe(maxInviteLinkPages);
  });
});

describe('invite links wiring', () => {
  it('keeps client overrides made after construction', async () => {
    const client = new TelegramMtprotoClient();
    const { context } = (
      client as unknown as {
        inviteLinks: {
          context: {
            toFiniteNumber: (value: unknown) => number | null;
            getInviteCreatorWithDetails: (
              ...args: unknown[]
            ) => Promise<unknown>;
          };
        };
      }
    ).inviteLinks;
    jest.spyOn(client, 'toFiniteNumber').mockReturnValue(42);
    jest
      .spyOn(client as never, 'getInviteCreatorWithDetails' as never)
      .mockResolvedValue('overridden' as never);

    expect(context.toFiniteNumber('1')).toBe(42);
    await expect(context.getInviteCreatorWithDetails({}, {})).resolves.toBe(
      'overridden',
    );
  });
});
