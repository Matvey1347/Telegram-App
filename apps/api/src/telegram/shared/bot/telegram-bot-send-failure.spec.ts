import { TelegramBotApiClient } from './telegram-bot-api.client';
import {
  classifyBotSendFailure,
  describeSendFailure,
} from './telegram-bot-send-failure';

const fetchFailure = (cause: object) =>
  Object.assign(new TypeError('fetch failed'), { cause });

describe('Bot API send that never connected', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    { code: 'ENOTFOUND', syscall: 'getaddrinfo' },
    { code: 'EAI_AGAIN', syscall: 'getaddrinfo' },
    { code: 'ECONNREFUSED', syscall: 'connect' },
    { code: 'ETIMEDOUT', syscall: 'connect' },
    { code: 'UND_ERR_CONNECT_TIMEOUT' },
    {
      errors: [
        { code: 'ENETUNREACH', syscall: 'connect' },
        { code: 'ETIMEDOUT', syscall: 'connect' },
      ],
    },
  ])('is safe to send again: %j', (cause) => {
    expect(
      classifyBotSendFailure('sendPhoto', fetchFailure(cause)),
    ).toMatchObject({
      notSent: true,
      explicitRejected: true,
      errorCode: 408,
    });
  });

  it.each([
    fetchFailure({ code: 'ECONNRESET', syscall: 'read' }),
    fetchFailure({ code: 'UND_ERR_SOCKET' }),
    fetchFailure({ code: 'EHOSTUNREACH', syscall: 'read' }),
    fetchFailure({ code: 'ENETUNREACH', syscall: 'write' }),
    fetchFailure({
      errors: [{ code: 'ECONNREFUSED' }, { code: 'ECONNRESET' }],
    }),
    new DOMException('timeout', 'TimeoutError'),
    new SyntaxError('Unexpected token <'),
  ])('stays uncertain when the request may have left: %o', (error) => {
    expect(classifyBotSendFailure('sendPhoto', error)).not.toHaveProperty(
      'notSent',
    );
  });

  it('marks the error thrown by the client only for sends', async () => {
    process.env.TELEGRAM_TRANSPORT_ENABLED ??= 'true';
    jest.spyOn(global, 'fetch').mockImplementation(async () => {
      throw fetchFailure({ code: 'ECONNREFUSED', syscall: 'connect' });
    });
    const client = new TelegramBotApiClient();
    await expect(
      client.sendMessage('1:token', { chat_id: '1', text: 'x' }),
    ).rejects.toMatchObject({ notSent: true });
    await expect(
      client.call('1:token', 'getChat', { chat_id: '1' }),
    ).rejects.not.toHaveProperty('notSent');
    expect(
      (global.fetch as jest.Mock).mock.calls.map(([, init]) => init.redirect),
    ).toEqual(['error', undefined]);
    await expect(
      client.sendPhoto('1:token', { chat_id: '1', photo: 'x' }),
    ).rejects.toBeDefined();
    expect((global.fetch as jest.Mock).mock.calls.at(-1)[1].redirect).toBe(
      'error',
    );
  });

  it('logs the HTTP status of an unreadable gateway answer', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(async () => new Response('<html>', { status: 502 }));
    const error = await new TelegramBotApiClient()
      .sendMessage('1:token', { chat_id: '1', text: 'x' })
      .catch((caught) => caught);
    expect(error).not.toHaveProperty('notSent');
    expect(describeSendFailure(error)).toContain('status=502');
  });
});

describe('send failure description', () => {
  it('drops free text from names and cause codes', () => {
    const error = Object.assign(new Error('x'), {
      name: '123:token private text',
      cause: { code: 'https://api/bot123:token', name: 'private text' },
    });
    expect(describeSendFailure(error)).toBe(
      'error=unknown cause=- code=- status=-',
    );
  });
});
