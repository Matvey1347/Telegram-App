import { TelegramCrmRuntimeController } from './telegram-crm-runtime.controller';

describe('local CRM chat send', () => {
  it('refuses the local endpoint with no opt-in before calling the sender', async () => {
    const previous = process.env;
    process.env = {
      ...previous,
      NODE_ENV: 'development',
      DATABASE_ENV: 'local',
      DATABASE_URL: 'postgresql://localhost:5432/stand',
      TELEGRAM_TRANSPORT_DISABLED: 'true',
      TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
    };
    delete process.env.TELEGRAM_LOCAL_CRM_MANUAL_SEND;
    try {
      const sends = { send: jest.fn() };
      const controller = new TelegramCrmRuntimeController(
        {} as never,
        {} as never,
        sends as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        controller.sendLocalChat({ sub: 'user' } as never, 'conversation', {
          text: 'Hello',
          clientIdempotencyKey: 'key',
        }),
      ).rejects.toThrow('TELEGRAM_TRANSPORT_DISABLED');
      expect(sends.send).not.toHaveBeenCalled();
    } finally {
      process.env = previous;
    }
  });
  it('passes an explicitly requested chat send to the local manual path', async () => {
    const previous = process.env;
    process.env = {
      ...previous,
      NODE_ENV: 'development',
      DATABASE_ENV: 'local',
      DATABASE_URL: 'postgresql://localhost:5432/stand',
      TELEGRAM_TRANSPORT_DISABLED: 'true',
      TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
      TELEGRAM_LOCAL_CRM_MANUAL_SEND: 'true',
    };
    try {
      const sends = { send: jest.fn().mockResolvedValue({ ok: true }) };
      const controller = new TelegramCrmRuntimeController(
        {} as never,
        {} as never,
        sends as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const dto = { text: 'Hello', clientIdempotencyKey: 'key' };
      await expect(
        controller.sendLocalChat({ sub: 'user' } as never, 'conversation', dto),
      ).resolves.toEqual({ ok: true });
      expect(sends.send).toHaveBeenCalledWith(
        'user',
        'conversation',
        dto,
        true,
      );
    } finally {
      process.env = previous;
    }
  });

  it('rejects follow-up bulk sends before the send service runs', async () => {
    const previous = process.env;
    process.env = {
      ...previous,
      NODE_ENV: 'development',
      DATABASE_ENV: 'local',
      DATABASE_URL: 'postgresql://localhost:5432/stand',
      TELEGRAM_TRANSPORT_DISABLED: 'true',
      TELEGRAM_MTPROTO_LOCAL_READONLY_ACCOUNT_IDS: '7700000001',
      TELEGRAM_LOCAL_CRM_MANUAL_SEND: 'true',
    };
    try {
      const sends = { send: jest.fn() };
      const controller = new TelegramCrmRuntimeController(
        {} as never,
        {} as never,
        sends as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        controller.sendLocalChat({ sub: 'user' } as never, 'conversation', {
          text: 'Hello',
          clientIdempotencyKey: 'key',
          followUpWaterline: '2026-01-01T00:00:00Z',
        }),
      ).rejects.toThrow();
      expect(sends.send).not.toHaveBeenCalled();
    } finally {
      process.env = previous;
    }
  });
});
