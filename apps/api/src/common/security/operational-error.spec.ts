import {
  sanitizeOperationalError,
  sanitizeStoredFailureReason,
} from './operational-error';

describe('sanitizeOperationalError', () => {
  it('redacts provider credentials and removes control characters', () => {
    const value = sanitizeOperationalError(
      new Error(
        'Telegram https://api.telegram.org/bot123456:abcdefghijklmnopqrstuvwxyz/sendMessage token=super-secret\nfailed',
      ),
    );

    expect(value).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(value).not.toContain('super-secret');
    expect(value).not.toContain('\n');
    expect(value).toContain('[REDACTED]');
  });

  it('redacts credentials embedded in quoted provider JSON', () => {
    const value = sanitizeOperationalError(
      'provider={"token":"telegram secret", "apiKey":"open-ai-key", "password":"p a s s"}',
    );
    expect(value).not.toContain('telegram secret');
    expect(value).not.toContain('open-ai-key');
    expect(value).not.toContain('p a s s');
  });

  it('uses a bounded fallback for non-errors', () => {
    expect(sanitizeOperationalError({ private: true }, 'Safe failure')).toBe(
      'Safe failure',
    );
    expect(sanitizeOperationalError('x'.repeat(1000))).toHaveLength(500);
  });
});

describe('sanitizeStoredFailureReason', () => {
  it.each([
    'FLOOD_WAIT {"session":"private value"}',
    'FLOOD_WAIT {"session" : "private value"}',
    "FLOOD_WAIT {'stringSession':'private value'}",
    'FLOOD_WAIT {\\"session\\":\\"private value\\"}',
    'FLOOD_WAIT {"session":{"key":"private value"}}',
    'FLOOD_WAIT {"apiHash":"private"}',
    'FLOOD_WAIT {"access_token":"private"}',
    'FLOOD_WAIT {"session":"private value cut off',
    'FLOOD_WAIT session=private',
    'FLOOD_WAIT password="two private words"',
    'FLOOD_WAIT session=password="two private words"',
    "FLOOD_WAIT password: 'two private words'",
    'FLOOD_WAIT access_token = "two private words"',
    'FLOOD_WAIT password="cut off private',
    'FLOOD_WAIT {"session":"a\\"b private"}',
    'FLOOD_WAIT {"password":"a\\"b private"}',
    'FLOOD_WAIT {"session":"a\\\\\\"b private"}',
    'FLOOD_WAIT {\\"session\\":\\"a\\\\\\"b private\\"}',
    'FLOOD_WAIT {"session":{"dc":{"id":2},"key":"private"}}',
    'FLOOD_WAIT {"session":["a]","private"]}',
    'FLOOD_WAIT sessionString: "private value"',
    'FLOOD_WAIT https://t.me/+private',
    'FLOOD_WAIT t.me/joinchat/private',
    'FLOOD_WAIT telegram.dog/private',
    'FLOOD_WAIT private.example.com',
    'FLOOD_WAIT www.example.travel/private?x=1',
    'FLOOD_WAIT example.travel:8443/private',
    'FLOOD_WAIT tg:join?invite=private',
    'FLOOD_WAIT joinchat/private',
  ])('keeps the cause and drops the private part of %s', (reason) => {
    const value = sanitizeStoredFailureReason(reason);
    expect(value).toContain('FLOOD_WAIT');
    expect(value).not.toContain('private');
    expect(sanitizeStoredFailureReason(value)).toBe(value);
  });

  it.each([
    '{"session":"a\\"b private","code":"FLOOD_WAIT"}',
    '{"session":"private\\\\","code":"FLOOD_WAIT"}',
    '{\\"session\\":\\"a\\\\\\"b private\\",\\"code\\":\\"FLOOD_WAIT\\"}',
    'password="private words" then FLOOD_WAIT',
    'session=private, then FLOOD_WAIT',
  ])('keeps the cause written after the secret: %s', (reason) => {
    const value = sanitizeStoredFailureReason(reason);
    expect(value).toContain('FLOOD_WAIT');
    expect(value).not.toContain('private');
    expect(sanitizeStoredFailureReason(value)).toBe(value);
  });

  it('redacts before cutting the text to its limit', () => {
    const value = sanitizeStoredFailureReason(
      `${'x'.repeat(480)} {"session":"private value that is cut"}`,
    );
    expect(value).not.toContain('private');
  });

  it('stays fast on a huge provider response', () => {
    const startedAt = Date.now();
    expect(sanitizeStoredFailureReason('x'.repeat(1_000_000))).toHaveLength(
      500,
    );
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it.each([
    'CHANNEL_PRIVATE (caused by channels.GetFullChannel)',
    'SESSION_REVOKED: reconnect the account',
    'PASSWORD_HASH_INVALID: check the account',
    'connect ECONNREFUSED 149.154.167.50:443',
    'invite_links: No connected Telegram account',
  ])('leaves an ordinary cause readable: %s', (reason) => {
    expect(sanitizeStoredFailureReason(reason)).toBe(reason);
  });
});
