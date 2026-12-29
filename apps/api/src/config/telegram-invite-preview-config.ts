/** Dedicated credentials are optional; incomplete configuration disables previews. */
export function telegramInvitePreviewConfig(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const apiId = environment.TELEGRAM_INVITE_PREVIEW_API_ID?.trim();
  const apiHash = environment.TELEGRAM_INVITE_PREVIEW_API_HASH?.trim();
  const session = environment.TELEGRAM_INVITE_PREVIEW_SESSION?.trim();
  const workspaces = new Set(
    (environment.TELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
  if (
    !apiId ||
    !/^\d+$/.test(apiId) ||
    !apiHash ||
    !session ||
    !workspaces.size
  )
    return null;
  return { credentials: { apiId, apiHash, session }, workspaces };
}
