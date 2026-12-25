/** A downloaded photo beats any public address, which may answer with no picture. */
export function crmClientPhotoUrl(
  peerUrl: string | null | undefined,
  ownUrl: string | null | undefined,
  telegramUsername: string | null | undefined,
) {
  if (peerUrl?.startsWith("data:image/")) return peerUrl;
  const username = telegramUsername?.trim().replace(/^@+/, "");
  return (
    ownUrl ??
    peerUrl ??
    (username ? `https://t.me/i/userpic/320/${username}.jpg` : null)
  );
}
