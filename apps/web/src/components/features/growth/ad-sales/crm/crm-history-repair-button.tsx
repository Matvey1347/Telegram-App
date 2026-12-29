"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { repairCrmHistory } from "@/lib/features/growth/crm-history-repair";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useAppToast } from "@/providers/toast-provider";
import { useUiText } from "@/i18n/ui-text";

export function CrmHistoryRepairButton({ accountIds, disabled }: { accountIds: string[]; disabled: boolean }) {
  const tx = useUiText();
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
        title: tx("Telegram history repair"),
        message: tx("Finding conversations…"),
        icon: { emoji: "🔄" },
        current: 0,
      });
      try {
        const result = await repairCrmHistory(accountIds, abort.signal, (current, total) =>
          operation.update({ current, total, message: tx("{current} of {total} conversations checked", { current, total }) }));
        const message = tx("{conversations} conversations, {scanned} messages scanned, {updated} updated, {imported} added.", { conversations: result.conversations, scanned: result.scanned, updated: result.updated, imported: result.imported });
        if (result.failed) {
          operation.fail({ title: tx("Telegram history repair incomplete"), message: tx("{message} {failed} conversations failed.", { message, failed: result.failed }) });
        } else {
          operation.succeed({ title: tx("Telegram history repair complete"), message });
        }
        await Promise.all([
          client.invalidateQueries({ queryKey: telegramCrmKeys.messages() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.conversations() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() }),
          client.invalidateQueries({ queryKey: telegramCrmKeys.inboxLists() }),
        ]);
      } catch (error) {
        operation.fail({
          title: tx("Telegram history repair stopped"),
          message: abort.signal.aborted ? tx("The repair was cancelled.") : tx("Could not scan the selected Telegram accounts."),
        });
        if (!abort.signal.aborted) throw error;
      } finally {
        controller.current = null;
      }
    },
  });

  return repair.isPending ? <Button variant="secondary" onClick={() => controller.current?.abort()}>{tx("Stop history repair")}</Button>
    : <Button variant="secondary" disabled={disabled || !accountIds.length} onClick={() => repair.mutate()}>
        <History size={16} aria-hidden="true" />{" "}{tx("Repair message history")}
      </Button>;
}
