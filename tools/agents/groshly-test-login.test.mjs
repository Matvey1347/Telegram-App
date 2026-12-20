import assert from 'node:assert/strict';
import test from 'node:test';
import { assertTestAdmin, botFromLoginUrl, parseTestEnv } from './groshly-test-login.mjs';

const env = [
  '# Main Account', 'login=main@x', 'password=p0',
  '# test профиль', 'login="@tgManage770"', '',
  'TEST_WORKSPACE_ID=ws-1',
  '# Test Agent (workspace Test only)', 'login=agent@x', 'password="p1"',
].join('\n');

test('parseTestEnv takes the Test Agent pair, test workspace and Groshly test username', () => {
  assert.deepEqual(parseTestEnv(env), {
    email: 'agent@x', password: 'p1', workspaceId: 'ws-1', username: 'tgManage770',
  });
});

test('parseTestEnv fails loudly when a section is missing', () => {
  assert.throws(() => parseTestEnv('login=a'), /Test Agent/);
});

test('botFromLoginUrl extracts bot and token from the challenge link', () => {
  assert.deepEqual(botFromLoginUrl('https://t.me/Groshly_bot?start=finlogin_abc123'), {
    bot: 'Groshly_bot', token: 'abc123',
  });
  assert.throws(() => botFromLoginUrl('https://t.me/x?start=other'), /finlogin/);
});

test('assertTestAdmin accepts only the test admin username', () => {
  assertTestAdmin({ telegramUser: { username: 'TGmanage770', displayName: 'T' } }, 'tgManage770');
  assert.throws(
    () => assertTestAdmin({ telegramUser: { username: 'owner', displayName: 'O' } }, 'tgManage770'),
    /not the test admin/,
  );
  assert.throws(() => assertTestAdmin(null, 'tgManage770'), /not the test admin/);
});
