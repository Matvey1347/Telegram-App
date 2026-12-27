/** The explicitly dedicated account for invite previews. Empty disables MTProto previews. */
export function telegramInvitePreviewAccount(environment = process.env) {
  return environment.TELEGRAM_INVITE_PREVIEW_ACCOUNT_ID?.trim() || null;
}

export function telegramInvitePreviewWorkspaces(environment = process.env) {
  return new Set(
    (environment.TELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
}
