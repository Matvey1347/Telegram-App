import { ServiceUnavailableException } from '@nestjs/common';
import { TelegramBotApiClient } from '../bot/telegram-bot-api.client';
import { createTelegramMtprotoSession } from '../mtproto/telegram-mtproto-session.factory';
import { DEV_BOT_ID } from '../../../config/local-dev-bot';
import { assertTelegramTransportEnabled } from './telegram-transport-guard';

describe('Telegram transport guard', () => {
  const original = process.env.TELEGRAM_TRANSPORT_DISABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.TELEGRAM_TRANSPORT_DISABLED;
    else process.env.TELEGRAM_TRANSPORT_DISABLED = original;
    jest.restoreAllMocks();
  });

  it('refuses only when the flag is true', () => {
    expect(() => assertTelegramTransportEnabled({})).not.toThrow();
    expect(() =>
      assertTelegramTransportEnabled({ TELEGRAM_TRANSPORT_DISABLED: 'false' }),
    ).not.toThrow();
    expect(() =>
      assertTelegramTransportEnabled({ TELEGRAM_TRANSPORT_DISABLED: 'TRUE' }),
    ).toThrow(ServiceUnavailableException);
  });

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
    TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '42',
  };
  const reading = { ...stand, TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: 'true' };
  const allows = (
    environment: Record<string, string>,
    method: string,
    chatId?: unknown,
    token = `${DEV_BOT_ID}:dev`,
  ) => {
    try {
      assertTelegramTransportEnabled(environment, { token, method, chatId });
      return true;
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      return false;
    }
  };
  const receiving = ['getMe', 'getUpdates', 'getWebhookInfo', 'getFile', 'downloadFile', 'answerCallbackQuery'];
  const chatting = ['editMessageText', 'deleteMessage', 'sendChatAction'];
  const never = ['setWebhook', 'deleteWebhook', 'setMyCommands', 'banChatMember'];

  it('lets the dev bot of a local stand only send, and only to its owner', () => {
    expect(allows(stand, 'sendPhoto', '42')).toBe(true);
    expect(allows(stand, 'sendMessage', 42)).toBe(true);
    // A person from the copied database, a channel, a group, nobody.
    for (const chatId of ['43', '-1001952591661', '@some_channel', '', undefined])
      expect(allows(stand, 'sendMessage', chatId)).toBe(false);
    for (const method of [...receiving, ...chatting, ...never])
      expect(allows(stand, method, '42')).toBe(false);
    expect(allows(stand, 'sendMessage', '42', '123:real')).toBe(false);
    expect(() => assertTelegramTransportEnabled(stand)).toThrow(ServiceUnavailableException);
  });

  it('lets the stand that reads the bot also receive and tidy up the chat with the owner', () => {
    for (const method of receiving) expect(allows(reading, method)).toBe(true);
    for (const method of chatting) {
      expect(allows(reading, method, '42')).toBe(true);
      expect(allows(reading, method, '43')).toBe(false);
      expect(allows(reading, method, '-1001952591661')).toBe(false);
    }
    for (const method of never) expect(allows(reading, method, '42')).toBe(false);
    expect(allows(reading, 'getUpdates', undefined, '123:real')).toBe(false);
  });

  it.each<[string, Record<string, string>]>([
    ['a production process', { NODE_ENV: 'production' }],
    ['a hosted process', { RAILWAY_ENVIRONMENT_NAME: 'production' }],
    ['a remote database', { DATABASE_URL: 'postgresql://u:p@db.example/x' }],
    ['an unknown role', { TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'STAGING' }],
    ['the production token in LOCAL', { TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID }],
    ['nothing to compare the bot with', { TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: '' }],
    ['an empty list of dev bots', { TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '' }],
    ['an empty list of owners', { TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '' }],
  ])('keeps everything closed for %s', (_name, change) => {
    for (const method of ['sendMessage', ...receiving, ...chatting])
      expect(allows({ ...reading, ...change }, method, '42')).toBe(false);
  });

  it('keeps everything closed when the two bots are swapped as a whole', () => {
    const swapped = {
      ...reading,
      TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: '123:real',
      TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: '123:real',
      TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '123',
      TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID,
    };
    for (const method of ['sendMessage', ...receiving, ...chatting, ...never])
      expect(allows(swapped, method, '42', '123:real')).toBe(false);
  });

  it('keeps file downloads closed for the dev bot too', async () => {
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
    process.env.TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN = 'local-bot';
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    try {
      await expect(new TelegramBotApiClient().downloadFile('local-bot', 'photos/a.jpg', 1000)).rejects.toThrow(ServiceUnavailableException);
      await expect(new TelegramBotApiClient().call('local-bot', 'sendMessage', { chat_id: '-100123' })).rejects.toThrow(ServiceUnavailableException);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      delete process.env.TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN;
    }
  });

  it('refuses every Bot API request before the network is used', async () => {
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const client = new TelegramBotApiClient();
    await expect(client.call('token', 'sendMessage', {})).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(client.downloadFile('token', 'a/b', 10)).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(
      client.downloadUsernameProfilePhoto('example_bot'),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses MTProto sessions before any client is created', async () => {
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
    await expect(
      createTelegramMtprotoSession({ apiId: '1', apiHash: 'x', session: 's' }),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(
      createTelegramMtprotoSession({ apiId: '1', apiHash: 'x' }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it.each<[string, Record<string, string>]>([
    ['on a full stand', {}],
    ['with local CRM manual sending enabled', { TELEGRAM_LOCAL_CRM_MANUAL_SEND: 'true' }],
    ['also with no DATABASE_ENV', { DATABASE_ENV: '' }],
    ['also with a remote database', { DATABASE_URL: 'postgresql://db.example/x' }],
    ['also when the list has no numeric ids', { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '@name' }],
  ])('neither sends nor reads through the dev bot while MTProto accounts are listed, %s', (_name, change) => {
    // The same stand without the list lets both through.
    expect(allows(reading, 'sendMessage', '42')).toBe(true);
    const listed = { ...reading, TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '42', ...change };
    for (const method of ['sendMessage', 'sendPhoto', 'sendMediaGroup', ...receiving, ...chatting])
      expect(allows(listed, method, '42')).toBe(false);
  });
});
