import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PromoBatchSettings } from "@telegram-system/shared";
import { postImportStorageKey } from "@/hooks/telegram-post-import-poll-coordinator";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";

const RECOVERY_KEY = "promo-batch";

/** A batch started before a reload: the page then asks for the connection without waiting for the window. */
export const hasWaitingPromoBatch = (workspaceId: string) =>
  typeof window !== "undefined" &&
  Boolean(window.localStorage.getItem(postImportStorageKey(workspaceId, "multiple", RECOVERY_KEY)));

export type PromoBatch = ReturnType<typeof usePromoBatch>;

/**
 * Several promos with the settings of one form. The server keeps the settings and the bot creates the promos,
 * so the window only starts the batch and shows what came out of it, also after it was closed or reloaded.
 */
export function usePromoBatch({ open, available, workspaceId, botUsername }: {
  open: boolean;
  /** Only a new promo of a channel, a client or «Заливы» can be made in a batch. */
  available: boolean;
  workspaceId?: string | null;
  botUsername?: string | null;
}) {
  const i18n = useOptionalI18n();
  const queryClient = useQueryClient();
  const toast = useAppToast();
  const [switchedOn, setSwitchedOn] = useState(false);
  /** The form of one promo is open while a batch is still waited for. */
  const [aside, setAside] = useState(false);
  const [created, setCreated] = useState<string[] | null>(null);
  /** The form was opened beside the batch, so its draft may hold another promo by now. */
  const [formReused, setFormReused] = useState(false);
  const openRef = useRef(open);
  const t = i18n?.t;
  const flow = useTelegramSystemBotPostFlow({
    mode: "multiple",
    recoveryKey: RECOVERY_KEY,
    ownImport: true,
    importContext: "Promo batch",
    workspaceId,
    botUsername,
    enabled: available,
    onImported: (drafts) => {
      void queryClient.invalidateQueries({ queryKey: ["promos"] });
      void queryClient.invalidateQueries({ queryKey: ["channel-promos"] });
      // A form being filled in is not replaced by the result.
      if (openRef.current && !aside) setCreated(drafts.map((draft) => draft.title));
      else toast.pushToast(t?.("ads.promo_batch_created", { count: drafts.length }) ?? `Promos created: ${drafts.length}`, "success");
      setAside(false);
    },
    errorCopy: {
      start: t?.("ads.promo_batch_error_start"),
      active: t?.("ads.promo_error_active"),
      cancel: t?.("ads.promo_error_cancel"),
      read: t?.("ads.promo_batch_error_read"),
    },
  });
  const waiting = available && Boolean(flow.workflowId);
  // An error was read once the window that showed it is closed.
  const forgetError = flow.error && !flow.workflowId && flow.importStatus === "idle" ? flow.dropImport : undefined;
  const onClosedRef = useRef(forgetError);
  useEffect(() => { onClosedRef.current = forgetError; });
  useEffect(() => {
    openRef.current = open;
    if (open) return;
    onClosedRef.current?.();
    // A window opened again starts as a usual one; a batch still waited for is shown by its stage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSwitchedOn(false); setAside(false); setCreated(null);
  }, [open]);
  return {
    available,
    on: available && switchedOn && !waiting,
    /** Waited for behind the form of one promo. */
    aside: waiting && aside,
    formReused,
    setAside: (value: boolean) => {
      setAside(value);
      // The form is of one promo from now on, also after the batch is finished.
      if (value) { setFormReused(true); setSwitchedOn(false); }
    },
    setOn: setSwitchedOn,
    stage: available && created ? "done" as const : waiting && !aside ? "waiting" as const : "form" as const,
    starting: flow.importStatus === "working",
    created: created ?? [],
    error: !flow.error ? ""
      : flow.notListening ? t?.("postChoice.botNotListening") ?? flow.error
      : flow.terminalStatus === "EXPIRED" ? t?.("ads.promo_batch_expired") ?? flow.error
      : flow.error,
    botUrl: botUsername ? `https://t.me/${encodeURIComponent(botUsername.trim().replace(/^@+/, ""))}` : null,
    start: (settings: PromoBatchSettings) => { setAside(false); setFormReused(false); return flow.startImport(settings); },
    check: () => void flow.checkImport(),
    cancel: () => void flow.cancelImport(),
    again: () => setCreated(null),
  };
}
