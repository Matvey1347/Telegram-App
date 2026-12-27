import { TelegramUserAccountsService } from './telegram-user-accounts.service';
import { TelegramUserAccountQrLoginService } from './telegram-user-account-qr-login.service';
import { safeTelegramUserAccount } from './telegram-user-account-login-state';
import {
  assertTelegramLoginOpen,
  localStandCrmReading,
  telegramLoginApiHash,
  telegramLoginClosedReason,
} from './telegram-user-account-local-stand';

const OWNER = '7700000001';
const stand = {
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://localhost:5432/stand',
  TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: OWNER,
  TELEGRAM_API_ID: '123',
  TELEGRAM_API_HASH: ' stand-hash ',
};
const server = { NODE_ENV: 'production', RAILWAY_ENVIRONMENT: 'production' };
const account = {
  id: 'account-1',
  workspaceId: 'workspace-1',
  label: '@owner',
  apiId: '123',
  apiHashEncrypted: 'sanitized-1',
  apiHashIv: 'sanitized-2',
  apiHashAuthTag: 'sanitized-3',
  telegramUserId: OWNER,
  updatedAt: new Date('2026-12-24T10:00:00.000Z'),
};
const keys = Object.keys({ ...stand, ...server });
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
function environment(values: Record<string, string | undefined>) {
  for (const key of keys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
}

function dependencies(decrypt: () => string) {
  const update = jest.fn().mockResolvedValue({ count: 1 });
  return {
    update,
    prisma: {
      telegramUserAccountIntegration: { updateMany: update },
    } as never,
    encryptionService: {
      decrypt: jest.fn(decrypt),
      encrypt: jest.fn((value: string) => ({
        encrypted: `encrypted:${value}`,
        iv: 'iv',
        authTag: 'tag',
      })),
    } as never,
  };
}
const broken = () => {
  throw new Error('Unsupported state or unable to authenticate data');
};

describe('signing a Telegram account in on a local stand', () => {
  afterEach(() => environment(original));

  it('exposes local manual send only for a listed account with the separate flag enabled', () => {
    const previous = process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND;
    const connected = {
      ...account,
      status: 'connected',
      isActive: true,
      crmSyncEnabled: true,
    };
    try {
      environment(stand);
      delete process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND;
      expect(safeTelegramUserAccount(connected)).not.toHaveProperty(
        'localCrmManualSend',
      );
      process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND = 'true';
      expect(safeTelegramUserAccount(connected)).toHaveProperty(
        'localCrmManualSend',
        true,
      );
      expect(
        safeTelegramUserAccount({ ...connected, crmSyncEnabled: false }),
      ).not.toHaveProperty('localCrmManualSend');
      expect(
        safeTelegramUserAccount({ ...connected, telegramUserId: '7700000009' }),
      ).not.toHaveProperty('localCrmManualSend');
      environment({ ...stand, ...server });
      expect(safeTelegramUserAccount(connected)).not.toHaveProperty(
        'localCrmManualSend',
      );
    } finally {
      if (previous === undefined)
        delete process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND;
      else process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND = previous;
    }
  });

  it('says why a login is closed only where the transport is closed', () => {
    expect(telegramLoginClosedReason(account, server)).toBeNull();
    expect(telegramLoginClosedReason(account, {})).toBeNull();
    expect(telegramLoginClosedReason(account, stand)).toBeNull();
    for (const [row, values] of [
      [{ ...account, telegramUserId: '7700000009' }, stand],
      [{ ...account, telegramUserId: null }, stand],
      [account, { ...stand, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '' }],
      [account, { ...stand, ...server }],
    ] as const) {
      expect(telegramLoginClosedReason(row, values)).toBe('transport_closed');
      expect(() => assertTelegramLoginOpen(row, values)).toThrow(
        'TELEGRAM_TRANSPORT_DISABLED',
      );
    }
  });

  it('shows the reason in the account, and adds nothing on a server', () => {
    environment(server);
    expect(safeTelegramUserAccount({ ...account })).not.toHaveProperty(
      'loginClosedReason',
    );
    environment({ ...stand, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '' });
    expect(safeTelegramUserAccount({ ...account })).toHaveProperty(
      'loginClosedReason',
      'transport_closed',
    );
    environment(stand);
    expect(safeTelegramUserAccount({ ...account })).not.toHaveProperty(
      'loginClosedReason',
    );
  });

  it('takes the app hash of a listed account from the stand once, keeping the row version', async () => {
    const test = dependencies(broken);
    await expect(telegramLoginApiHash(test, account, stand)).resolves.toBe(
      'stand-hash',
    );
    expect(test.update).toHaveBeenCalledWith({
      where: { id: 'account-1', updatedAt: account.updatedAt },
      data: {
        apiHashEncrypted: 'encrypted:stand-hash',
        apiHashIv: 'iv',
        apiHashAuthTag: 'tag',
        updatedAt: account.updatedAt,
      },
    });
  });

  it('uses a readable hash as it is', async () => {
    const test = dependencies(() => 'stored-hash');
    await expect(telegramLoginApiHash(test, account, stand)).resolves.toBe(
      'stored-hash',
    );
    expect(test.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a server',
      { ...stand, ...server, TELEGRAM_TRANSPORT_DISABLED: undefined },
      account,
    ],
    [
      'an account that is not listed',
      stand,
      { ...account, telegramUserId: '7700000009' },
    ],
    ['another Telegram app', { ...stand, TELEGRAM_API_ID: '999' }, account],
    ['no hash in the settings', { ...stand, TELEGRAM_API_HASH: '' }, account],
  ])('keeps a broken hash an error for %s', async (_name, values, row) => {
    const test = dependencies(broken);
    await expect(telegramLoginApiHash(test, row, values)).rejects.toThrow(
      'unable to authenticate',
    );
    expect(test.update).not.toHaveBeenCalled();
  });

  it('refuses a QR login of an unlisted account before reading its secrets or Telegram', async () => {
    environment(stand);
    const loginWithQr = jest.fn();
    const decrypt = jest.fn();
    const service = new TelegramUserAccountQrLoginService(
      {
        telegramUserAccountIntegration: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ ...account, telegramUserId: '7700000009' }),
        },
      } as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { decrypt } as never,
      { loginWithQr } as never,
      { finalize: jest.fn() } as never,
    );
    await expect(
      service.login(
        'user',
        'account-1',
        jest.fn(),
        new AbortController().signal,
        jest.fn(),
      ),
    ).rejects.toThrow('TELEGRAM_TRANSPORT_DISABLED');
    expect(decrypt).not.toHaveBeenCalled();
    expect(loginWithQr).not.toHaveBeenCalled();
  });

  it('turns CRM reading on only for a listed account signing in on a stand', () => {
    expect(localStandCrmReading(OWNER, stand)).toEqual({
      isActive: true,
      crmSyncEnabled: true,
    });
    expect(localStandCrmReading('7700000009', stand)).toEqual({});
    expect(localStandCrmReading(OWNER, server)).toEqual({});
    expect(localStandCrmReading(OWNER, {})).toEqual({});
  });

  it('offers only QR on a stand, and changes nothing on a server', () => {
    environment(stand);
    expect(safeTelegramUserAccount({ ...account })).toHaveProperty(
      'codeLoginUnavailable',
      true,
    );
    expect(
      safeTelegramUserAccount({ ...account, phoneEncrypted: 'stored' }),
    ).toHaveProperty('codeLoginUnavailable', true);
    environment(server);
    expect(safeTelegramUserAccount({ ...account })).not.toHaveProperty(
      'codeLoginUnavailable',
    );
  });

  it('does not overwrite an account edited while its hash was restored', async () => {
    const test = dependencies(broken);
    test.update.mockResolvedValue({ count: 0 });
    await expect(telegramLoginApiHash(test, account, stand)).rejects.toThrow(
      'changed while signing in',
    );
  });

  it.each([
    ['no stored phone', {}],
    [
      'a stored phone',
      { phoneEncrypted: 'e', phoneIv: 'i', phoneAuthTag: 't' },
    ],
  ])(
    'refuses a code login on a stand with %s, a phone sent by hand included',
    async (_name, stored) => {
      environment(stand);
      const startLogin = jest.fn();
      const decrypt = jest.fn();
      const service = Object.assign(
        Object.create(TelegramUserAccountsService.prototype) as object,
        {
          getWorkspaceId: () => Promise.resolve('workspace-1'),
          prisma: {
            telegramUserAccountIntegration: {
              findFirst: jest.fn().mockResolvedValue({ ...account, ...stored }),
            },
          },
          encryptionService: { decrypt },
          mtprotoClient: { startLogin },
        },
      ) as unknown as TelegramUserAccountsService;
      await expect(
        service.startLogin('user', 'account-1', { phone: '+48000000000' }),
      ).rejects.toThrow('signs in by QR only');
      expect(decrypt).not.toHaveBeenCalled();
      expect(startLogin).not.toHaveBeenCalled();
    },
  );

  it('lets a switched-off account of the stand sign in, and marks nothing on a server', () => {
    environment(stand);
    expect(
      safeTelegramUserAccount({ ...account, status: 'disabled' }),
    ).toHaveProperty('localStandLogin', true);
    environment(server);
    expect(
      safeTelegramUserAccount({ ...account, status: 'disabled' }),
    ).not.toHaveProperty('localStandLogin');
  });
});
