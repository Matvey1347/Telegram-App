// The real session cookie is HttpOnly and scoped to /api/finance, so the Next
// server cannot see it when rendering "/". This readable hint cookie lets the
// server skip the landing for a signed-in browser on the very first frame. It
// is only a hint: /app still validates the session and clears a stale hint.
export const SESSION_HINT_COOKIE = "groshly-session-hint";
const SESSION_HINT_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // matches the 30-day session

export function isSessionHintValue(value: string | undefined | null): boolean {
  return value === "1";
}

export function writeSessionHint(authenticated: boolean, target: { cookie: string } = document) {
  target.cookie = authenticated
    ? `${SESSION_HINT_COOKIE}=1; Path=/; Max-Age=${SESSION_HINT_MAX_AGE_SECONDS}; SameSite=Lax`
    : `${SESSION_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}
