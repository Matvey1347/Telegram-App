"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { Button, FormField, Modal, Textarea } from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { chatRequestFailure } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useUiText } from "@/i18n/ui-text";

export function CrmUnansweredFollowUp({ workspaceId }: { workspaceId: string }) {
  const tx = useUiText();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ sent: number; unresolved: number } | null>(null);
  const action = useModalAction();
  const send = async (body: string) => {
    const outcome = await action.run(async () => {
      let cursor: string | undefined;
      let sent = 0;
      let unresolved = 0;
      do {
        const page = await telegramCrmApi.listUnansweredRecipients(workspaceId, cursor);
        for (const recipient of page.items) {
          try {
            await telegramCrmApi.sendManualMessage(recipient.conversationId, {
              text: body,
              clientIdempotencyKey: `follow-up:${recipient.waterline}`,
              followUpWaterline: recipient.waterline,
            });
            sent += 1;
          } catch (error) {
            unresolved += 1;
            const failure = chatRequestFailure(error);
            if (/429|FLOOD_WAIT|RATE_LIMIT|WORKSPACE_CHANGED/i.test(failure.errorCode)) {
              throw new Error(tx("Mailing stopped. Check workspace access or the Telegram limit."));
            }
          }
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return { sent, unresolved };
    }, { successMessage: (value) => tx("Sent: {sent}. Need checking: {unresolved}.", { sent: value.sent, unresolved: value.unresolved }) });
    void client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
    if (outcome.status !== "success") return;
    if (outcome.value.unresolved === 0) { setText(""); setResult(null); setOpen(false); }
    else setResult(outcome.value);
  };
  return (
    <>
      <Button type="button" variant="secondary" className="mb-2 w-full" onClick={() => { action.reset(); setResult(null); setOpen(true); }}>
        <Send size={15} aria-hidden="true" />{" "}{tx("Send message")}
      </Button>
      <Modal open={open} loading={action.pending} onClose={() => setOpen(false)} title={tx("To those who did not reply")} size="sm"
        footer={<Button type="submit" form="crm-unanswered-form" loading={action.pending} disabled={action.pending || !text.trim()}>
          <Send size={16} aria-hidden="true" />{" "}{tx("Confirm sending")}
        </Button>}>
        <form id="crm-unanswered-form" className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!action.pending && text.trim()) void send(text.trim());
        }}>
          <p className="text-sm text-neutral-400">{tx("The message goes to the clients you can access in the “No reply” column across all list pages.")}</p>
          <FormField label={tx("Telegram message")}>
            <Textarea aria-label={tx("Telegram message")} value={text} onChange={(event) => setText(event.target.value)} maxLength={4096} />
          </FormField>
          {result ? <p role="status" className="text-sm tabular-nums">{tx("Sent")}{" "}{result.sent}{tx(". Need checking")}{" "}{result.unresolved}.</p> : null}
        </form>
      </Modal>
    </>
  );
}
