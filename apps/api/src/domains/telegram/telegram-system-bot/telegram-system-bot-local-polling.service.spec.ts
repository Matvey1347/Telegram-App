import { TelegramSystemBotLocalPollingService } from './telegram-system-bot-local-polling.service';

describe('TelegramSystemBotLocalPollingService', () => {
  const saved = { ...process.env };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  let service: TelegramSystemBotLocalPollingService;

  const setup = (webhook = '') => {
    const api = {
      getWebhookInfo: jest.fn().mockResolvedValue({ url: webhook }),
      // An empty long poll never ends in these tests.
      getUpdates: jest.fn(() => new Promise<unknown[]>(() => undefined)),
      deleteWebhook: jest.fn(),
    };
    const runtime = {
      polling: false,
      processUpdate: jest.fn().mockResolvedValue({ status: 'PROCESSED' }),
    };
    service = new TelegramSystemBotLocalPollingService(
      { environment: 'LOCAL', token: 'dev' } as never,
      api as never,
      runtime as never,
    );
    return { api, runtime };
  };

  beforeEach(() => {
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
    process.env.TELEGRAM_TRANSPORT_ALLOWED_BOT_TOKEN = 'dev';
    process.env.TELEGRAM_SYSTEM_BOT_LOCAL_POLLING = 'true';
  });
  afterEach(() => {
    service.onModuleDestroy();
    process.env = { ...saved };
  });

  it('hands every message to the bot and goes on after one that fails', async () => {
    const { api, runtime } = setup();
    api.getUpdates.mockResolvedValueOnce([{ update_id: 7 }, { update_id: 8 }]);
    runtime.processUpdate.mockRejectedValueOnce(new Error('bad message'));
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(true);
    expect(runtime.processUpdate.mock.calls).toEqual([
      [{ update_id: 7 }],
      [{ update_id: 8 }],
    ]);
    expect(api.getUpdates).toHaveBeenLastCalledWith('dev', {
      timeout: 10,
      offset: 9,
    });
    service.onModuleDestroy();
    expect(runtime.polling).toBe(false);
  });

  it('says it does not listen while a webhook takes the messages, and never removes it', async () => {
    const { api, runtime } = setup('https://api.example.com/hook');
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(false);
    expect(api.getUpdates).not.toHaveBeenCalled();
    expect(api.deleteWebhook).not.toHaveBeenCalled();
  });

  it('stops saying it listens when Telegram refuses, for example to a second reader', async () => {
    const { api, runtime } = setup();
    api.getUpdates.mockRejectedValueOnce(new Error('Conflict'));
    service.onModuleInit();
    await flush();
    expect(runtime.polling).toBe(false);
  });

  it.each([
    ['no flag', { TELEGRAM_SYSTEM_BOT_LOCAL_POLLING: '' }],
    ['an open transport', { TELEGRAM_TRANSPORT_DISABLED: 'false' }],
  ])('does nothing with %s', async (_name, environment) => {
    Object.assign(process.env, environment);
    const { api } = setup();
    service.onModuleInit();
    await flush();
    expect(api.getWebhookInfo).not.toHaveBeenCalled();
  });
});
