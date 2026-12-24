/**
 * Error text for the CI log. Playwright puts request headers and URLs into its
 * call log, so credentials are removed before the text is shortened.
 */
const REDACTED = '[redacted]';
const HEADER = /((?:^|\n)[^\S\n]*(?:-[^\S\n]+)?(?:(?:proxy-)?authorization|(?:set-)?cookie|x-[\w-]*(?:token|secret|key|signature))[^\S\n]*:)[^\n]*/gi;
const URL_USER = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"'`]+@/gi;
const PARAM = /([?&#](?:[\w-]*(?:token|secret|password|signature|session|api_?key)|code|key|sig|hash|tgWebAppData)=)[^&\s"'`#]+/gi;
const FIELD = /((["']?)[\w-]*(?:token|secret|password|cookie|authorization|api_?key)\2\s*:\s*)(["'])(?:\\.|(?!\3)[^\\\n])*\3/gi;
const ANSI = /\u001b\[[0-9;]*m/g;

function redactSecrets(text) {
  return text
    .replace(ANSI, '')
    .replace(HEADER, `$1 ${REDACTED}`)
    .replace(URL_USER, `$1${REDACTED}@`)
    .replace(PARAM, `$1${REDACTED}`)
    .replace(FIELD, `$1$3${REDACTED}$3`);
}

/** Keeps the start and the tail: the cause is often at the end of the log. */
function errorSummary(error) {
  const message = redactSecrets(String(error?.message ?? error));
  return message.length <= 2400 ? message : message.slice(0, 320) + '\n…\n' + message.slice(-2000);
}

module.exports = { errorSummary, redactSecrets };
