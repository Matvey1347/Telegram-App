"use client";

import { Send } from "lucide-react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { Button } from "@/components/ui/v2/primitives";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { useI18n } from "@/providers/i18n-provider";

/** Sends the post to the user's own chat with the bot, to see it as Telegram shows it. */
export function SendPostButton({ draft, connected }: { draft: TelegramSystemBotPostDraft; connected: boolean }) {
  const { t } = useI18n();
  // Without an owner of its own the flow neither sees nor touches the import of the window.
  const flow = useTelegramSystemBotPostFlow({ mode: "single", ownImport: true, enabled: false });
  if (!connected) return null;
  return <>
    <Button variant="secondary" className="w-full" loading={flow.sendStatus === "working"} onClick={() => void flow.send(draft)}>
      {flow.sendStatus !== "working" && <Send size={18} aria-hidden />}{t(flow.sendStatus === "working" ? "postChoice.sending" : flow.sendStatus === "done" ? "postChoice.sent" : "postChoice.send")}</Button>
    {flow.error && <p role="alert" className="mt-2 text-sm text-rose-300">{t("postChoice.sendFailed")}</p>}
  </>;
}
