import { useEffect, useRef, useState } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { postImportStorageKey } from "@/hooks/telegram-post-import-poll-coordinator";
import { dropOldRowImports, hasOldRowImports, settleOldRowImports } from "./old-row-imports";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";

export type PostChoiceBot = ReturnType<typeof usePostChoiceBot>;

/**
 * The system bot of a window with one or many posts. A person can be waited for only one post at a time, so the
 * window has one bot, and it remembers which row (`owner`) asked. The wait belongs to the draft of the window
 * (`scope`): it goes on after a reload and never reaches another draft.
 */
export function usePostChoiceBot({ workspaceId, botUsername, connected, scope, wholeRow, context, enabled = true, onImported }: {
  workspaceId?: string | null; botUsername?: string | null;
  /** Null while it is not known yet: until then the bot is neither offered nor said to be missing. */
  connected?: boolean | null;
  scope?: string | null;
  /** The row that stands for all of them, if the window has one: a wait stored without a row was for it. */
  wholeRow?: string;
  /** The name of the import in the bot. */
  context?: string;
  /** False while the rows are not there: the post waits in the bot. */
  enabled?: boolean;
  /** Put it with `withBotPost`: the row may be gone, or have another answer by then. */
  onImported: (owner: string, draft: TelegramSystemBotPostDraft) => void;
}) {
  const base = workspaceId && scope ? postImportStorageKey(workspaceId, "single", scope) : null, key = base && `${base}:row`;
  const [settled, setSettled] = useState<string | null>(null);
  const latest = useRef(onImported);
  useEffect(() => { latest.current = onImported; }, [onImported]);
  const [waiting, setWaiting] = useState(""), [starting, setStarting] = useState(""), [last, setLast] = useState("");
  useEffect(() => {
    if (base && key && wholeRow && localStorage.getItem(base) && !localStorage.getItem(key)) localStorage.setItem(key, wholeRow);
    // The row is stored next to the import that the flow restores by itself.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWaiting(key ? localStorage.getItem(key) ?? "" : ""); setStarting(""); setLast("");
  }, [base, key, wholeRow]);
  useEffect(() => {
    if (!base || !scope || !enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!hasOldRowImports(base)) return setSettled(base);
    let current = true;
    void settleOldRowImports({ base, scope, isCurrent: () => current, onPost: (row, draft) => latest.current(row, draft), onWaiting: setWaiting })
      .then(() => { if (current) setSettled(base); });
    return () => { current = false; };
  }, [base, scope, enabled]);
  const forget = () => {
    if (key) localStorage.removeItem(key);
    setWaiting("");
  };
  const flow = useTelegramSystemBotPostFlow({
    mode: "single", recoveryKey: base && settled === base ? scope ?? undefined : undefined, ownImport: true, importContext: context, workspaceId, botUsername,
    // A post is not taken from the bot while it is not known whose it is.
    enabled: enabled && Boolean(waiting),
    onImported: draft => {
      const owner = key && localStorage.getItem(key);
      forget();
      if (owner) onImported(owner, draft);
    },
  });
  // The bot gave the wait up: the row goes back to its own answer, and only says that nothing came.
  const { terminalStatus } = flow;
  useEffect(() => {
    if (!waiting || !terminalStatus || terminalStatus === "COMPLETED") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLast(waiting);
    forget();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the wait ends: another draft may already wait for its own post
  }, [terminalStatus]);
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
    if (base) dropOldRowImports(base, owner === wholeRow ? undefined : owner);
    if (owner !== undefined && owner !== waiting && owner !== starting) return;
    flow.dropImport();
    forget(); setStarting("");
  };
  const status = (owner: string) => ({
    state: starting === owner ? "starting" as const : waiting === owner && flow.importStatus === "waiting" ? "waiting" as const : "idle" as const,
    failed: Boolean(flow.error) && (last || waiting) === owner,
    /** The server does not hear the bot, so trying again changes nothing. */
    notListening: flow.notListening,
  });
  return { connected: connected === null ? null : connected === true, username: botUsername?.trim().replace(/^@+/, "") || null, waitingFor: waiting, take, cancel, status };
}
