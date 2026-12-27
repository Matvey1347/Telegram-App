"use client";

import { useEffect, type ReactNode } from "react";
import { Bot, ChevronUp, PencilLine, Send } from "lucide-react";
import { Button, FormError } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";

export function PromoPostEditorSection({
  expanded,
  hasContent,
  connected,
  connectionLoading,
  importStatus,
  sendStatus,
  dots,
  error,
  onImport,
  onSend,
  onToggleEditor,
  children,
}: {
  expanded: boolean;
  hasContent: boolean;
  connected: boolean;
  connectionLoading: boolean;
  importStatus: "idle" | "working" | "waiting" | "done";
  sendStatus: "idle" | "working" | "waiting" | "done";
  dots: number;
  error?: string;
  onImport: () => void;
  onSend: () => void;
  onToggleEditor: () => void;
  children: ReactNode;
}) {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const ensureNamespaces = i18n?.ensureNamespaces;
  useEffect(() => { if (v2 && ensureNamespaces) void ensureNamespaces(["ad-sales/common"]); }, [v2, ensureNamespaces]);
  const tr = (key: TranslationKey, fallback: string) => {
    const translated = v2 ? i18n?.t(key) : undefined;
    return translated && translated !== key ? translated : fallback;
  };
  return (
    <section
      aria-label={tr("ads.post_title", "Promo post")}
      className="rounded-xl border border-blue-900/70 bg-blue-950/20 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600/20 text-blue-300">
            <Bot size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-medium text-white">{tr("ads.post_title", "Promo post")}</h3>
            <p className="mt-0.5 text-xs text-neutral-400">
              {importStatus === "working"
                ? `${tr("ads.post_preparing_bot", "Preparing the bot")}${".".repeat(dots)}`
                : importStatus === "waiting"
                  ? `${tr("ads.post_waiting_forward", "Waiting for your forwarded post")}${".".repeat(dots)}`
                  : hasContent
                    ? tr("ads.post_edit_existing", "Edit the current post manually or replace it with one forwarded through the bot.")
                    : tr("ads.post_edit_new", "Edit the post manually or forward an existing Telegram post through the bot.")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={
              !connected ||
              connectionLoading ||
              importStatus === "working" ||
              importStatus === "waiting"
            }
            onClick={onImport}
          >
            <Bot size={15} />
            {importStatus === "working"
              ? `${tr("ads.post_preparing", "Preparing")}${".".repeat(dots)}`
              : importStatus === "waiting"
                ? tr("ads.post_waiting_bot", "Waiting for bot…")
                : importStatus === "done"
                  ? tr("ads.post_imported", "✅ Imported from bot")
                  : error
                    ? tr("ads.post_retry", "Try again")
                    : tr("ads.post_import", "Import from bot")}
          </Button>
          {!expanded ? (
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 text-xs"
              disabled={
                !connected ||
                connectionLoading ||
                sendStatus === "working" ||
                !hasContent
              }
              onClick={onSend}
            >
              <Send size={15} />
              {sendStatus === "working"
                ? `${tr("ads.post_sending", "Sending")}${".".repeat(dots)}`
                : sendStatus === "done"
                  ? tr("ads.post_sent", "✅ Sent to bot")
                  : tr("ads.post_send", "Send to bot")}
            </Button>
          ) : null}
          <Button
            type="button"
            className="h-8 px-3 text-xs"
            aria-expanded={expanded}
            onClick={onToggleEditor}
          >
            {expanded ? <ChevronUp size={15} /> : <PencilLine size={15} />}
            {expanded
              ? tr("ads.post_hide_editor", "Hide editor")
              : hasContent
                ? `✅ ${tr("ads.post_edit", "Edit manually")}`
                : tr("ads.post_edit", "Edit manually")}
          </Button>
        </div>
      </div>
      {error ? (
        <div className="mt-3">
          <FormError message={error} />
        </div>
      ) : null}
      {!connectionLoading && !connected ? (
        <p className="mt-2 text-xs text-amber-300">
          {tr("ads.post_connect_bot", "Connect the workspace system bot to use post forwarding.")}
        </p>
      ) : null}
      {expanded ? <div className="mt-3">{children}</div> : null}
    </section>
  );
}
