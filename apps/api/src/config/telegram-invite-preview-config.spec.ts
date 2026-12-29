import { telegramInvitePreviewConfig } from './telegram-invite-preview-config';

it('enables a dedicated preview session only with complete credentials and allowed workspaces', () => {
  expect(telegramInvitePreviewConfig({})).toBeNull();
  const env = {
    TELEGRAM_INVITE_PREVIEW_API_ID: '123',
    TELEGRAM_INVITE_PREVIEW_API_HASH: 'synthetic-hash',
    TELEGRAM_INVITE_PREVIEW_SESSION: 'synthetic-session',
    TELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS: 'test, working',
  };
  const config = telegramInvitePreviewConfig(env);
  expect(config?.credentials).toEqual({
    apiId: '123',
    apiHash: 'synthetic-hash',
    session: 'synthetic-session',
  });
  expect(config?.workspaces.has('test')).toBe(true);
  expect(config?.workspaces.has('other')).toBe(false);
  expect(
    telegramInvitePreviewConfig({
      ...env,
      TELEGRAM_INVITE_PREVIEW_SESSION: '',
    }),
  ).toBeNull();
});
