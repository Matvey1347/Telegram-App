import { useEffect, useState } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { postImportStorageKey } from "@/hooks/telegram-post-import-poll-coordinator";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";

export type PostChoiceBot = ReturnType<typeof usePostChoiceBot>;

/**
 * The system bot of a window with one or many posts. A person can be waited for only one post at a time, so the
 * window has one bot, and it remembers which row (`owner`) asked. The wait belongs to the draft of the window
 * (`scope`): it goes on after a reload and never reaches another draft.
 */
export function usePostChoiceBot({ workspaceId, botUsername, connected, scope, context, enabled, onImported }: {
  workspaceId?: string | null; botUsername?: string | null; connected?: boolean;
  scope?: string | null;
  /** The name of the import in the bot. */
  context?: string;
  /** False while the rows are not there: the post waits in the bot. */
  enabled?: boolean;
  /** Put it with `withBotPost`: the row may be gone, or have another answer by then. */
  onImported: (owner: string, draft: TelegramSystemBotPostDraft) => void;
}) {
  const key = workspaceId && scope ? `${postImportStorageKey(workspaceId, "single", scope)}:row` : null;
  const [waiting, setWaiting] = useState(""), [starting, setStarting] = useState(""), [last, setLast] = useState("");
  useEffect(() => {
    // The row is stored next to the import that the flow restores by itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(key ? localStorage.getItem(key) ?? "" : ""); setStarting(""); setLast("");
  }, [key]);
  const forget = () => {
    if (key) localStorage.removeItem(key);
    setWaiting("");
  };
  const flow = useTelegramSystemBotPostFlow({
    mode: "single", recoveryKey: scope ?? undefined, ownImport: true, importContext: context, workspaceId, botUsername, enabled,
    onImported: draft => {
      const owner = key && localStorage.getItem(key);
      forget();
      if (owner) onImported(owner, draft);
    },
  });
  const take = async (owner: string) => {
    setStarting(owner); setLast(owner);
    // Asks before it replaces the post that another row waits for.
    if (await flow.startImport() && key) {
      localStorage.setItem(key, owner);
      setWaiting(owner);
    }
    setStarting(current => current === owner ? "" : current);
  };
  /** Ends the wait of this row, or of any without a row. Another row's one goes on. */
  const cancel = (owner?: string) => {
    if (owner !== undefined && owner !== waiting && owner !== starting) return;
    flow.dropImport();
    forget(); setStarting("");
  };
  const status = (owner: string) => ({
    state: starting === owner ? "starting" as const : waiting === owner && flow.importStatus === "waiting" ? "waiting" as const : "idle" as const,
    failed: Boolean(flow.error) && (last || waiting) === owner,
  });
  return { connected: connected === true, username: botUsername?.trim().replace(/^@+/, "") || null, waitingFor: waiting, take, cancel, status };
}
