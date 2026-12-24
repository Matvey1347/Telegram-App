"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { repairCrmHistory } from "@/lib/features/growth/crm-history-repair";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useAppToast } from "@/providers/toast-provider";

export function CrmHistoryRepairButton({ accountIds, disabled }: { accountIds: string[]; disabled: boolean }) {
  const client = useQueryClient();
  const { startOperation } = useAppToast();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const repair = useMutation({
    mutationFn: async () => {
      const abort = new AbortController();
      controller.current = abort;
      const operation = startOperation({
        id: "telegram-crm-history-repair",
        title: "Telegram history repair",
        message: "Finding conversations…",
        icon: { emoji: "🔄" },
        current: 0,
      });
      try {
        const result = await repairCrmHistory(accountIds, abort.signal, (current, total) =>
          operation.update({ current, total, message: `${current} of ${total} conversations checked` }));
        const message = `${result.conversations} conversations, ${result.scanned} messages scanned, ${result.updated} updated, ${result.imported} added.`;
        if (result.failed) {
          operation.fail({ title: "Telegram history repair incomplete", message: `${message} ${result.failed} conversations failed.` });
        } else {
          operation.succeed({ title: "Telegram history repair complete", message });
        }
        await Promise.all([
          client.invalidateQueries({ queryKey: telegramCrmKeys.messages() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.conversations() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.inboxLists() }),
        ]);
      } catch (error) {
        operation.fail({
          title: "Telegram history repair stopped",
          message: abort.signal.aborted ? "The repair was cancelled." : "Could not scan the selected Telegram accounts.",
        });
        if (!abort.signal.aborted) throw error;
      } finally {
        controller.current = null;
      }
    },
  });

  return repair.isPending ? <Button variant="secondary" onClick={() => controller.current?.abort()}>Stop history repair</Button>
    : <Button variant="secondary" disabled={disabled || !accountIds.length} onClick={() => repair.mutate()}>
        <History size={16} aria-hidden="true" /> Repair message history
      </Button>;
}
