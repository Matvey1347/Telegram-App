import { localReadonlyMtproto } from './local-readonly-mtproto';

const stand = {
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://localhost:5432/stand',
  TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001, 7700000002',
};

describe('localReadonlyMtproto', () => {
  it('names only the listed accounts on a local stand', () => {
    const accounts = localReadonlyMtproto(stand);
    expect(accounts?.allows('7700000001')).toBe(true);
    expect(accounts?.allows(7700000002)).toBe(true);
    expect(accounts?.allows(BigInt(7700000002))).toBe(true);
    expect(accounts?.allows('7700000003')).toBe(false);
    expect(accounts?.allows(undefined)).toBe(false);
    expect(accounts?.allows('')).toBe(false);
  });

  it.each([
    ['an empty setting', { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '' }],
    [
      'a setting without numeric ids',
      { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '@tgManage770, *' },
    ],
    ['an open transport', { TELEGRAM_TRANSPORT_DISABLED: 'false' }],
    ['production', { NODE_ENV: 'production' }],
    ['an unnamed environment', { NODE_ENV: undefined }],
    ['a hosting platform', { RAILWAY_ENVIRONMENT: 'production' }],
    ['a database that is not marked local', { DATABASE_ENV: 'production' }],
    [
      'a database on another machine',
      { DATABASE_URL: 'postgresql://db.example.com/app' },
    ],
    ['no database address', { DATABASE_URL: undefined }],
  ])('refuses with %s', (_name, change) => {
    expect(localReadonlyMtproto({ ...stand, ...change })).toBeNull();
  });
});
