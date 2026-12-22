import {
  createTelegramMtprotoAccounts,
  createTelegramMtprotoInviteLinks,
  createTelegramMtprotoPublicationTransport,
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

describe('publication transport wiring', () => {
  type Context = {
    closeClient: (client: unknown) => Promise<void>;
    createClient: (params: unknown) => Promise<unknown>;
    resolveStoredChannel: (...args: unknown[]) => Promise<unknown>;
    toTelegramDate: (value: unknown) => Date | null;
    withTimeout: (...args: unknown[]) => unknown;
    getChannelMessagesFromCutoff: (...args: unknown[]) => Promise<unknown>;
    downloadPublishImage: (url: string, index: number) => Promise<unknown>;
    convertImageBufferWithSips: (...args: unknown[]) => Promise<unknown>;
    telegramMetadataTimeoutMs: number;
    telegramResolveTimeoutMs: number;
  };

  it('keeps client overrides made after construction', () => {
    const client = new TelegramMtprotoClient();
    const { context } = (
      client as unknown as { publicationTransport: { context: Context } }
    ).publicationTransport;
    const override = (name: string) =>
      jest.spyOn(client as never, name as never).mockReturnValue(name as never);
    for (const name of [
      'closeClient',
      'createClient',
      'resolveStoredChannel',
      'toTelegramDate',
      'withTimeout',
      'getChannelMessagesFromCutoff',
      'downloadPublishImage',
      'convertImageBufferWithSips',
    ]) {
      override(name);
    }

    expect(context.closeClient({})).toBe('closeClient');
    expect(context.createClient({})).toBe('createClient');
    expect(context.resolveStoredChannel({}, {})).toBe('resolveStoredChannel');
    expect(context.toTelegramDate(1)).toBe('toTelegramDate');
    expect(context.withTimeout({}, 1, 'x')).toBe('withTimeout');
    expect(context.getChannelMessagesFromCutoff({}, {}, {})).toBe(
      'getChannelMessagesFromCutoff',
    );
    expect(context.downloadPublishImage('u', 0)).toBe('downloadPublishImage');
    expect(context.convertImageBufferWithSips(Buffer.alloc(0), 'x')).toBe(
      'convertImageBufferWithSips',
    );
    expect(context.telegramMetadataTimeoutMs).toBe(10_000);
    expect(context.telegramResolveTimeoutMs).toBe(20_000);
  });
});

describe('createTelegramMtprotoPublicationTransport', () => {
  it('resolves client methods at call time and keeps private members', async () => {
    const client = new TelegramMtprotoClient();
    const transport = createTelegramMtprotoPublicationTransport(client, {
      telegramResolveTimeoutMs: 5,
    } as unknown as Parameters<
      typeof createTelegramMtprotoPublicationTransport
    >[1]);
    const { context } = transport as unknown as {
      context: {
        telegramResolveTimeoutMs: number;
        createClient: (params: unknown) => Promise<unknown>;
      };
    };
    const session = {};
    jest.spyOn(client, 'createClient').mockResolvedValue(session as never);

    await expect(context.createClient({})).resolves.toBe(session);
    expect(context.telegramResolveTimeoutMs).toBe(5);
  });
});
