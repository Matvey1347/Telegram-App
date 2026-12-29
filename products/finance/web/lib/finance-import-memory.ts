/** Private browsing can refuse storage: then the notes live as long as the open page. */
const unstored = new Map<string, string>();

/** Browser notes of an import. */
function storage(kind: "localStorage" | "sessionStorage", key: string) {
  return {
    read: () => {
      try {
        return window[kind].getItem(key);
      } catch {
        return unstored.get(key) ?? null;
      }
    },
    write: (value: string | null) => {
      try {
        if (value === null) window[kind].removeItem(key);
        else window[kind].setItem(key, value);
      } catch {
        if (value === null) unstored.delete(key);
        else unstored.set(key, value);
      }
    },
  };
}

/** The run whose end the person has not been told yet. */
export const untoldFinanceImport = (botId: string) =>
  storage("localStorage", `finance-import-run:${botId}`);

const replacement = (botId: string) =>
  storage("sessionStorage", `finance-replacement:${botId}`);

/**
 * One replacement keeps one command, also after a reload: the server uses it to tell a repeated request from a new
 * replacement by the same file.
 */
export async function financeReplacementCommand(botId: string, file: File) {
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
    ),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const saved = replacement(botId).read();
  if (saved?.endsWith(`:${digest}`)) return saved;
  const command = `${crypto.randomUUID()}:${digest}`;
  replacement(botId).write(command);
  return command;
}

export const forgetFinanceReplacement = (botId: string) =>
  replacement(botId).write(null);
