import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { DEV_BOT_ID } from '../../../config/local-dev-bot';
import { TelegramSystemBotLocalPollingService } from './telegram-system-bot-local-polling.service';

describe('TelegramSystemBotLocalPollingService', () => {
  const saved = { ...process.env };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const message = (
    update_id: number,
    from = 42,
    chat = from,
    type = 'private',
  ) => ({
    update_id,
    message: { from: { id: from }, chat: { id: chat, type } },
  });
  let service: TelegramSystemBotLocalPollingService;

  const setup = (
    webhook = '',
    username = 'dev_bot',
    token = `${DEV_BOT_ID}:dev`,
  ) => {
    const api = {
      getMe: jest.fn().mockResolvedValue({ id: Number(DEV_BOT_ID), username }),
      getWebhookInfo: jest.fn().mockResolvedValue({ url: webhook }),
      // The first read answers at once; the next one waits and never ends in these tests.
      getUpdates: jest
        .fn<Promise<unknown[]>, unknown[]>()
        .mockReturnValue(new Promise(() => undefined)),
      deleteWebhook: jest.fn(),
    };
    const runtime = {
      polling: false,
      processUpdate: jest.fn().mockResolvedValue({ status: 'PROCESSED' }),
    };
    service = new TelegramSystemBotLocalPollingService(
      { token, username: '@Dev_bot' } as never,
      api as never,
      runtime as never,
    );
    return { api, runtime };
  };

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    for (const key of Object.keys(process.env))
      if (key.startsWith('RAILWAY_')) delete process.env[key];
    Object.assign(process.env, {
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
      TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: 'true',
    });
  });
  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
    process.env = { ...saved };
  });

  it('is ready only after the first successful read', async () => {
    const { api, runtime } = setup();
    let answer!: (updates: unknown[]) => void;
    api.getUpdates.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    );
    service.onModuleInit();
    await flush();
    expect(api.getUpdates.mock.calls[0][1]).toEqual({ timeout: 0 });
    expect(runtime.polling).toBe(false);
    answer([]);
    await flush();
    expect(runtime.polling).toBe(true);
    expect(api.getUpdates.mock.calls[1][1]).toEqual({ timeout: 10 });
  });

  it('handles the messages of the owner and stays silent for everybody else', async () => {
    const { api, runtime } = setup();
    api.getUpdates.mockResolvedValueOnce([
      message(1),
      message(2, 43),
      message(3, 42, -100, 'supergroup'),
      { update_id: 4, my_chat_member: { chat: { id: 42, type: 'private' } } },
      {
        update_id: 5,
        callback_query: {
          from: { id: 43 },
          message: { chat: { id: 43, type: 'private' } },
        },
      },
      { update_id: 6 },
    ]);
    service.onModuleInit();
    await flush();
    expect(runtime.processUpdate.mock.calls).toEqual([[message(1)]]);
    expect(api.getUpdates.mock.calls[1][1]).toEqual({ timeout: 10, offset: 7 });
  });

  it('does not confirm a message the database could not take, and asks for it again', async () => {
    const { api, runtime } = setup();
    api.getUpdates
      .mockResolvedValueOnce([message(7), message(8), message(9)])
      .mockResolvedValueOnce([message(8), message(9)]);
    runtime.processUpdate
      .mockResolvedValueOnce({ status: 'PROCESSED' })
      .mockRejectedValueOnce(new Error('database is away'));
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(false);
    expect(runtime.processUpdate).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(15_000);
    await flush();
    expect(api.getUpdates.mock.calls[1][1]).toEqual({ timeout: 0, offset: 8 });
    expect(runtime.processUpdate.mock.calls.slice(2)).toEqual([
      [message(8)],
      [message(9)],
    ]);
    expect(api.getUpdates.mock.calls[2][1]).toEqual({
      timeout: 10,
      offset: 10,
    });
  });

  it('stops for good when another server reads the same bot', async () => {
    const { api, runtime } = setup();
    api.getUpdates.mockResolvedValueOnce([]).mockRejectedValueOnce(
      new TelegramBotApiError('Conflict', 'PERMANENT', {
        explicitRejected: true,
        errorCode: 409,
      }),
    );
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(false);
    jest.advanceTimersByTime(600_000);
    await flush();
    expect(api.getUpdates).toHaveBeenCalledTimes(2);
  });

  it('waits while a webhook takes the messages, and never removes it', async () => {
    const { api, runtime } = setup('https://api.example.com/hook');
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(false);
    expect(api.getUpdates).not.toHaveBeenCalled();
    api.getWebhookInfo.mockResolvedValue({ url: '' });
    jest.advanceTimersByTime(15_000);
    await flush();
    expect(api.getUpdates).toHaveBeenCalled();
    expect(api.deleteWebhook).not.toHaveBeenCalled();
  });

  it('does not read a bot that Telegram names differently', async () => {
    const { api } = setup('', 'real_bot');
    service.onModuleInit();
    await flush();
    expect(api.getUpdates).not.toHaveBeenCalled();
  });

  it('does not read before Telegram has said whose token it is, and asks again later', async () => {
    const { api, runtime } = setup();
    api.getMe
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ id: 123, username: 'dev_bot' });
    service.onModuleInit();
    await flush();
    jest.advanceTimersByTime(15_000);
    await flush();
    expect(api.getMe).toHaveBeenCalledTimes(2);
    expect(api.getWebhookInfo).not.toHaveBeenCalled();
    expect(api.getUpdates).not.toHaveBeenCalled();
    expect(runtime.polling).toBe(false);
    jest.advanceTimersByTime(15_000);
    await flush();
    expect(api.getUpdates).toHaveBeenCalled();
  });

  it('breaks off the current read when the stand stops', async () => {
    const { api } = setup();
    service.onModuleInit();
    await flush();
    const signal = api.getUpdates.mock.calls[0][2] as AbortSignal;
    service.onModuleDestroy();
    expect(signal.aborted).toBe(true);
  });

  it.each<[string, Record<string, string>]>([
    ['no flag', { TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: '' }],
    ['an open transport', { TELEGRAM_TRANSPORT_DISABLED: 'false' }],
    ['no owner', { TELEGRAM_SYSTEM_BOT_LOCAL_OWNER_IDS: '' }],
    ['production', { NODE_ENV: 'production' }],
    [
      'the two bots swapped as a whole',
      {
        TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN: '123:real',
        TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: '123:real',
        TELEGRAM_SYSTEM_BOT_LOCAL_BOT_IDS: '123',
        TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID,
      },
    ],
    [
      'the production bot',
      { TELEGRAM_SYSTEM_BOT_PRODUCTION_BOT_ID: DEV_BOT_ID },
    ],
  ])('does nothing with %s', async (_name, environment) => {
    Object.assign(process.env, environment);
    const { api } = setup(
      '',
      'dev_bot',
      process.env.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN,
    );
    service.onModuleInit();
    await flush();
    expect(api.getMe).not.toHaveBeenCalled();
  });
});
