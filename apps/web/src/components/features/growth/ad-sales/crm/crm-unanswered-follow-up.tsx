"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { Button, FormField, Modal, Textarea } from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { chatRequestFailure } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

export function CrmUnansweredFollowUp({ workspaceId }: { workspaceId: string }) {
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
              throw new Error("Рассылка остановлена. Проверьте доступ к workspace или ограничение Telegram.");
            }
          }
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return { sent, unresolved };
    }, { successMessage: (value) => `Отправлено ${value.sent}. Требуют проверки ${value.unresolved}.` });
    void client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
    if (outcome.status !== "success") return;
    if (outcome.value.unresolved === 0) { setText(""); setResult(null); setOpen(false); }
    else setResult(outcome.value);
  };
  return (
    <>
      <Button type="button" variant="secondary" className="mb-2 w-full" onClick={() => { action.reset(); setResult(null); setOpen(true); }}>
        <Send size={15} aria-hidden="true" /> Отправить сообщение
      </Button>
      <Modal open={open} loading={action.pending} onClose={() => setOpen(false)} title="Тем, кто не ответил" size="sm"
        footer={<Button type="submit" form="crm-unanswered-form" loading={action.pending} disabled={action.pending || !text.trim()}>
          <Send size={16} aria-hidden="true" /> Подтвердить отправку
        </Button>}>
        <form id="crm-unanswered-form" className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!action.pending && text.trim()) void send(text.trim());
        }}>
          <p className="text-sm text-neutral-400">Сообщение получат доступные вам клиенты из колонки «Не ответил» во всех страницах списка.</p>
          <FormField label="Сообщение Telegram">
            <Textarea aria-label="Сообщение Telegram" value={text} onChange={(event) => setText(event.target.value)} maxLength={4096} />
          </FormField>
          {result ? <p role="status" className="text-sm tabular-nums">Отправлено {result.sent}. Требуют проверки {result.unresolved}.</p> : null}
        </form>
      </Modal>
    </>
  );
}
