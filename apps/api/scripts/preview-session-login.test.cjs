const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loginAndCopy } = require('./preview-session-login.cjs');

test('creates a new session and copies only after the transport closes', async () => {
  const events = [];
  const client = {
    start: async (input) => {
      assert.equal(await input.phoneNumber(), 'phone');
      assert.equal(await input.phoneCode(), 'code');
      assert.equal(await input.password(), 'password');
    },
    session: { save: () => 'synthetic-session' },
    destroy: async () => {
      events.push('closed');
    },
  };
  const inputs = ['phone', 'code', 'password'];
  let copied;
  await loginAndCopy({
    client,
    prompt: async () => inputs.shift(),
    copy: async (value) => {
      events.push('copied');
      copied = value;
    },
    apiId: '123',
    apiHash: 'a'.repeat(32),
    workspaces: 'test,working',
  });
  assert.deepEqual(events, ['closed', 'copied']);
  assert.equal(
    copied,
    `TELEGRAM_INVITE_PREVIEW_API_ID=123\nTELEGRAM_INVITE_PREVIEW_API_HASH=${'a'.repeat(32)}\nTELEGRAM_INVITE_PREVIEW_SESSION=synthetic-session\nTELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS=test,working\n`,
  );
});

test('does not copy a session when transport shutdown fails', async () => {
  let copied = false;
  const client = {
    start: async () => {},
    session: { save: () => 'synthetic-session' },
    destroy: async () => {
      throw Error('failed');
    },
  };
  await assert.rejects(
    loginAndCopy({
      client,
      prompt: async () => '',
      copy: async () => {
        copied = true;
      },
      apiId: '123',
      apiHash: 'a'.repeat(32),
      workspaces: 'test',
    }),
  );
  assert.equal(copied, false);
});

test('rejects missing workspace IDs without starting Telegram or copying', async () => {
  let started = false;
  let copied = false;
  const client = {
    start: async () => {
      started = true;
    },
    destroy: async () => {},
  };
  await assert.rejects(
    loginAndCopy({
      client,
      prompt: async () => '',
      copy: async () => {
        copied = true;
      },
      apiId: '123',
      apiHash: 'a'.repeat(32),
      workspaces: '',
    }),
  );
  assert.equal(started, false);
  assert.equal(copied, false);
});
