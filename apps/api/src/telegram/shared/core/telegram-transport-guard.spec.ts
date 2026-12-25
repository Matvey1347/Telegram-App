import { ServiceUnavailableException } from '@nestjs/common';
import { TelegramBotApiClient } from '../bot/telegram-bot-api.client';
import { createTelegramMtprotoSession } from '../mtproto/telegram-mtproto-session.factory';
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

  it('lets the named dev bot only send a preview to a private chat while the transport is closed', () => {
    const closed = { TELEGRAM_TRANSPORT_DISABLED: 'true', TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: 'local-bot' };
    const send = (token: string, method: string, chatId: unknown, environment: Record<string, string> = closed) =>
      assertTelegramTransportEnabled(environment, { token, method, chatId });
    expect(() => send('local-bot', 'sendPhoto', '123456789')).not.toThrow();
    expect(() => send('local-bot', 'sendMessage', 42)).not.toThrow();
    // Channels and groups have negative ids; no publishing.
    expect(() => send('local-bot', 'sendMessage', '-1001952591661')).toThrow(ServiceUnavailableException);
    expect(() => send('local-bot', 'sendMessage', '@some_channel')).toThrow(ServiceUnavailableException);
    // Other methods (webhook, menu, edits, deletes) stay closed even for the dev bot.
    for (const method of ['setWebhook', 'getWebhookInfo', 'setMyCommands', 'editMessageText', 'deleteMessage'])
      expect(() => send('local-bot', method, '123')).toThrow(ServiceUnavailableException);
    expect(() => send('production-bot', 'sendMessage', '123')).toThrow(ServiceUnavailableException);
    expect(() => assertTelegramTransportEnabled(closed)).toThrow(ServiceUnavailableException);
    expect(() => send('local-bot', 'sendMessage', '123', { TELEGRAM_TRANSPORT_DISABLED: 'true' })).toThrow(ServiceUnavailableException);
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

  it('sends nothing through the dev bot on a stand that reads MTProto accounts', () => {
    const stand = {
      TELEGRAM_TRANSPORT_DISABLED: 'true',
      TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: 'local-bot',
      NODE_ENV: 'development',
      DATABASE_ENV: 'local',
      DATABASE_URL: 'postgresql://localhost:5432/stand',
      TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
    };
    for (const method of ['sendMessage', 'sendPhoto', 'sendMediaGroup'])
      expect(() =>
        assertTelegramTransportEnabled(stand, {
          token: 'local-bot',
          method,
          chatId: '7700000001',
        }),
      ).toThrow(ServiceUnavailableException);
  });

  it.each([
    ['no DATABASE_ENV', {}],
    ['a remote database', { DATABASE_URL: 'postgresql://db.example/x' }],
    ['a list without numeric ids', { TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '@name' }],
  ])('keeps the dev bot silent while accounts are listed, also with %s', (_name, change) => {
    expect(() =>
      assertTelegramTransportEnabled(
        {
          TELEGRAM_TRANSPORT_DISABLED: 'true',
          TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: 'local-bot',
          TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
          ...change,
        },
        { token: 'local-bot', method: 'sendMessage', chatId: '42' },
      ),
    ).toThrow(ServiceUnavailableException);
  });
});
