import { DEV_BOT_ID, localDevBot } from './local-dev-bot';

/** A complete local stand; every test breaks one thing. */
const stand = {
  NODE_ENV: 'development',
  DATABASE_ENV: 'local',
  DATABASE_URL: 'postgresql://u:p@localhost:5433/x',
  TELEGRAM_TRANSPORT_DISABLED: 'true',
  TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: `${DEV_BOT_ID}:dev`,
  TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'LOCAL',
  TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: `${DEV_BOT_ID}:dev`,
  TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: DEV_BOT_ID,
  TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: '123',
  TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '42, 43',
  TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: 'true',
};

describe('localDevBot', () => {
  it('gives the dev bot of a local stand to its owner only', () => {
    const bot = localDevBot(stand);
    expect(bot).toMatchObject({ token: `${DEV_BOT_ID}:dev`, reads: true });
    expect(bot?.owns(42)).toBe(true);
    expect(bot?.owns('43')).toBe(true);
    for (const stranger of [44, '4', '-42', '', undefined, null, {}])
      expect(bot?.owns(stranger)).toBe(false);
    expect(
      localDevBot({ ...stand, TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: '' })?.reads,
    ).toBe(false);
  });

  it.each<[string, Record<string, string>]>([
    ['production', { NODE_ENV: 'production' }],
    ['an unnamed environment', { NODE_ENV: '' }],
    ['the production database', { DATABASE_ENV: 'production' }],
    ['a database elsewhere', { DATABASE_URL: 'postgresql://u:p@db.example/x' }],
    ['a hosted process', { RAILWAY_ENVIRONMENT_NAME: 'production' }],
    ['the production role', { TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'PRODUCTION' }],
    ['an unknown role', { TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'STAGING' }],
    ['no role', { TELEGRAM_SYSTEM_BOT_ENVIRONMENT: '' }],
    ['another allowed token', { TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: '778:x' }],
    ['no list of dev bots', { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '' }],
    ['a bot not on the list', { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '778' }],
    [
      'no production bot to compare with',
      { TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: '' },
    ],
    [
      'the production bot as the dev bot',
      { TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID },
    ],
    [
      'the two bots swapped as a whole: tokens, list and ids',
      {
        TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: '123:real',
        TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: '123:real',
        TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '123',
        TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID,
      },
    ],
    [
      'a dev bot that is off the list',
      { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '123' },
    ],
    ['no owner', { TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '' }],
    [
      'a stand that reads MTProto accounts',
      { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001' },
    ],
    [
      'accounts listed wrongly',
      { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '@name' },
    ],
    ['a group as the owner', { TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '-100' }],
  ])('refuses %s', (_name, change) => {
    expect(localDevBot({ ...stand, ...change })).toBeNull();
  });
});
