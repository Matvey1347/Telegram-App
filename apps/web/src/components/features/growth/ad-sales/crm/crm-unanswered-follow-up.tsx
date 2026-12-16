"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { Button, FormField, Modal, Textarea } from "@/components/ui/primitives";
import { chatRequestFailure } from "@/lib/features/growth/crm-chat-actions-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

export function CrmUnansweredFollowUp({ workspaceId }: { workspaceId: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [progress, setProgress] = useState({ sent: 0, unresolved: 0 });
  const send = useMutation({
    mutationFn: async (body: string) => {
      setProgress({ sent: 0, unresolved: 0 });
      let cursor: string | undefined;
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
            setProgress((current) => ({ ...current, sent: current.sent + 1 }));
          } catch (error) {
            unresolved += 1;
            setProgress((current) => ({ ...current, unresolved: current.unresolved + 1 }));
            const failure = chatRequestFailure(error);
            if (/429|FLOOD_WAIT|RATE_LIMIT|WORKSPACE_CHANGED/i.test(failure.errorCode)) {
              throw new Error("Рассылка остановлена. Проверьте доступ к workspace или ограничение Telegram.");
            }
          }
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return unresolved;
    },
    onSuccess: (unresolved) => {
      if (unresolved === 0) { setText(""); setOpen(false); }
    },
    onSettled: () => client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() }),
  });
  const close = () => {
    if (!send.isPending) setOpen(false);
  };
  return (
    <>
      <Button type="button" variant="secondary" className="mb-2 w-full" onClick={() => { send.reset(); setOpen(true); }}>
        <Send size={15} aria-hidden="true" /> Отправить сообщение
      </Button>
      <Modal open={open} loading={send.isPending} onClose={close} title="Тем, кто не ответил" size="sm">
        <form className="space-y-3" onSubmit={(event) => {
          event.preventDefault();
          if (!send.isPending && text.trim()) send.mutate(text.trim());
        }}>
          <p className="text-sm text-neutral-400">Сообщение получат доступные вам клиенты из колонки «Не ответил» во всех страницах списка.</p>
          <FormField label="Сообщение Telegram">
            <Textarea aria-label="Сообщение Telegram" value={text} onChange={(event) => setText(event.target.value)} maxLength={4096} disabled={send.isPending} />
          </FormField>
          {send.isSuccess || send.isError ? (
            <p role="status" className="text-sm tabular-nums">Отправлено {progress.sent}. Требуют проверки {progress.unresolved}.</p>
          ) : null}
          {send.isError ? <p role="alert" className="text-sm text-rose-400">{send.error instanceof Error ? send.error.message : "Не удалось продолжить рассылку."}</p> : null}
          <Button type="submit" loading={send.isPending} disabled={send.isPending || !text.trim()}>
            <Send size={16} aria-hidden="true" /> Подтвердить отправку
          </Button>
        </form>
      </Modal>
    </>
  );
}
