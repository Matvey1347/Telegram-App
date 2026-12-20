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

  it('lets only the named local system bot token through the closed transport', () => {
    const closed = { TELEGRAM_TRANSPORT_DISABLED: 'true', TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: 'local-bot' };
    expect(() => assertTelegramTransportEnabled(closed, 'local-bot')).not.toThrow();
    expect(() => assertTelegramTransportEnabled(closed, 'production-bot')).toThrow(ServiceUnavailableException);
    expect(() => assertTelegramTransportEnabled(closed)).toThrow(ServiceUnavailableException);
    expect(() => assertTelegramTransportEnabled({ TELEGRAM_TRANSPORT_DISABLED: 'true' }, 'local-bot')).toThrow(ServiceUnavailableException);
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
});
