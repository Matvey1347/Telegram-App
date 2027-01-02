import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PromoBatchSettings } from "@telegram-system/shared";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppToast } from "@/providers/toast-provider";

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
  const [created, setCreated] = useState<string[] | null>(null);
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
    // A window opened again starts as a usual one; a batch still waited for is shown by its stage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!open) { setSwitchedOn(false); setCreated(null); }
  }, [open]);
  const t = i18n?.t;
  const flow = useTelegramSystemBotPostFlow({
    mode: "multiple",
    recoveryKey: "promo-batch",
    ownImport: true,
    importContext: "Promo batch",
    workspaceId,
    botUsername,
    enabled: available,
    onImported: (drafts) => {
      void queryClient.invalidateQueries({ queryKey: ["promos"] });
      void queryClient.invalidateQueries({ queryKey: ["channel-promos"] });
      if (openRef.current) setCreated(drafts.map((draft) => draft.title));
      else toast.pushToast(t?.("ads.promo_batch_created", { count: drafts.length }) ?? `Promos created: ${drafts.length}`, "success");
    },
    errorCopy: {
      start: t?.("ads.promo_batch_error_start"),
      active: t?.("ads.promo_error_active"),
      cancel: t?.("ads.promo_error_cancel"),
      read: t?.("ads.promo_batch_error_read"),
    },
  });
  const waiting = available && Boolean(flow.workflowId);
  return {
    available,
    on: available && switchedOn,
    setOn: setSwitchedOn,
    stage: available && created ? "done" as const : waiting ? "waiting" as const : "form" as const,
    starting: flow.importStatus === "working",
    created: created ?? [],
    error: flow.error,
    botUrl: botUsername ? `https://t.me/${encodeURIComponent(botUsername.trim().replace(/^@+/, ""))}` : null,
    start: (settings: PromoBatchSettings) => flow.startImport(settings),
    check: () => void flow.checkImport(),
    cancel: () => void flow.cancelImport(),
    again: () => setCreated(null),
  };
}
