"use client";

import { Send } from "lucide-react";
import { useState } from "react";
import { Button, FormField, Modal, Textarea } from "@/components/ui/primitives";
import { useJobAdmission } from "@/hooks/use-job-admission";
import { useModalAction } from "@/hooks/use-modal-action";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { useUiText } from "@/i18n/ui-text";

export function CrmUnansweredFollowUp({ workspaceId }: { workspaceId: string }) {
  const tx = useUiText();
  const admitJob = useJobAdmission();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const action = useModalAction();
  const send = async (body: string) => {
    const outcome = await action.run(() =>
      admitJob(
        JSON.stringify([workspaceId, body]),
        (key) => telegramCrmApi.admitFollowUpMailing(workspaceId, body, key),
        workspaceId,
      ),
    );
    if (outcome.status !== "success") return;
    // From here the shared job layer shows the progress and the outcome.
    setText("");
    setOpen(false);
  };
  return (
    <>
      <Button type="button" variant="secondary" className="mb-2 w-full" onClick={() => { action.reset(); setOpen(true); }}>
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
        </form>
      </Modal>
    </>
  );
}
