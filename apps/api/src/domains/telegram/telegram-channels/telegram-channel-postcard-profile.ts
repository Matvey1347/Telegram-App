export function telegramAiPostingPostcardProfile(title?: string | null) {
  const name = title
    ?.toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (name === 'листівки привітання щодня') return 'daily';
  if (name === 'улюблені листівки') return 'loved';
  return undefined;
}
