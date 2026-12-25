"use client";

import { useState } from "react";
import { nexeloqIconPresentation } from "@telegram-system/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Save } from "lucide-react";
import type { TelegramUserAccount } from "@/lib/api";
import { telegramUserAccountsApi } from "@/lib/api";
import { Button, MultiSelect } from "@/components/ui/primitives";
import { scheduledTaskKeys, telegramAccountKeys } from "@/lib/query-keys";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useAppToast } from "@/providers/toast-provider";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { useOptionalI18n } from "@/providers/i18n-provider";

import { CrmHistoryRepairButton } from "./crm-history-repair-button";
import { useUiText } from "@/i18n/ui-text";

function nexeloqToastIcon(key: Parameters<typeof nexeloqIconPresentation>[0]) {
  const icon = nexeloqIconPresentation(key);
  return icon.type === "unicode"
    ? { emoji: icon.value, imageUrl: icon.telegramCustomEmojiAssetUrl }
    : undefined;
}

export function CrmAccountSyncPanel({ canEdit }: { canEdit: boolean }) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const i18n = useOptionalI18n();
  const { startOperation } = useAppToast();
  const accounts = useQuery({
    queryKey: telegramAccountKeys.accounts(),
    queryFn: telegramUserAccountsApi.list,
    staleTime: 24 * 60 * 60_000,
  });
  const connected = (accounts.data ?? []).filter(
    (account) => account.status === "connected",
  );
  const savedSelected = connected
    .filter((item) => item.crmSyncEnabled)
    .map((item) => item.id);
  const [selectedDraft, setSelectedDraft] = useState<string[] | null>(null);
  const selected = selectedDraft ?? savedSelected;
  const save = useMutation({
    mutationFn: async () => {
      const selectedSet = new Set(selected);
      const changed = connected.filter(
        (account) => account.crmSyncEnabled !== selectedSet.has(account.id),
      );
      for (const account of changed) {
        await telegramCrmApi.updateAccountCapabilities(account.id, {
          crmSyncEnabled: selectedSet.has(account.id),
        });
      }
      return { changed };
    },
    onSuccess: async () => {
      setSelectedDraft(null);
      queryClient.setQueryData<TelegramUserAccount[]>(
        telegramAccountKeys.accounts(),
        (current = []) =>
          current.map((account) => ({
            ...account,
            crmSyncEnabled: selected.includes(account.id),
          })),
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.contactLists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.inboxLists(),
        }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.unread() }),
        queryClient.invalidateQueries({ queryKey: scheduledTaskKeys.root }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.settings() }),
      ]);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramAccountKeys.accounts(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.contactLists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.inboxLists(),
        }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.unread() }),
      ]);
    },
  });
  const sync = useMutation({
    mutationFn: async (mode: "all" | "schedules") => {
      if (hasUnsavedChanges) {
        await save.mutateAsync();
      }
      const results = [];
      const schedules = { checked: 0, found: 0, updated: 0, failed: 0 };
      const operation = startOperation({
        id: "telegram-crm-manual-sync",
        title: tx("Telegram CRM sync"),
        message: tx("Preparing the selected Telegram accounts…"),
        icon: { emoji: "🔄" },
        current: 0,
        total: selected.length,
      });
      try {
        for (const [index, accountId] of selected.entries()) {
          operation.update({
            message: tx("Syncing account {n} of {total}", { n: index + 1, total: selected.length }),
            current: index,
            total: selected.length,
          });
          if (mode === "all") {
            let exhausted: boolean;
            do {
              const result = await telegramCrmApi.initialSync(accountId);
              results.push(result);
              exhausted = result.exhausted;
              if (!exhausted && !result.nextCursor) {
                throw new Error(tx("Telegram stopped the import before the end of the dialog list."));
              }
            } while (!exhausted);
          }
          let cursor: string | undefined;
          do {
            const page = await telegramCrmApi.syncTelegramSchedules(accountId, cursor);
            schedules.checked += page.checked;
            schedules.failed += page.failed;
            schedules.found += page.scheduledDialogs ?? 0;
            schedules.updated += page.updatedDialogs ?? 0;
            operation.update({
              message: tx("Chats checked: {checked}. With scheduled messages: {found}.", { checked: schedules.checked, found: schedules.found }),
              current: index,
              total: selected.length,
            });
            cursor = page.nextCursor ?? undefined;
          } while (cursor);
        }
        if (schedules.failed) throw new Error(tx("Could not check {failed} of {checked} chats.", { failed: schedules.failed, checked: schedules.checked }));
        const scheduleSummary = tx("Checked {checked} chats. With a queue: {found}. Updated: {updated}.", { checked: schedules.checked, found: schedules.found, updated: schedules.updated });
        const importedConversations = results.reduce(
          (total, result) => total + result.importedConversations,
          0,
        );
        const importedMessages = results.reduce(
          (total, result) => total + result.importedMessages,
          0,
        );
        const summary = mode === "schedules" ? scheduleSummary
          : tx("Imported {chats} chats and {messages} messages. {schedules}", { chats: importedConversations, messages: importedMessages, schedules: scheduleSummary });
        operation.succeed({
          title: mode === "schedules" ? tx("Telegram queue updated") : tx("Telegram CRM sync complete"),
          message: summary,
          progressSummary: { successful: selected.length, failed: 0 },
          icon: nexeloqToastIcon("successful"),
        });
        return summary;
      } catch (error) {
        operation.fail({
          title: tx("Telegram CRM sync failed"),
          message: tx("Conversation sync failed. You can safely retry it."),
          details: error instanceof Error ? error.message : undefined,
          icon: nexeloqToastIcon("error"),
        });
        throw error;
      }
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() }),
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.contactLists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramCrmKeys.inboxLists(),
        }),
        queryClient.invalidateQueries({ queryKey: telegramCrmKeys.unread() }),
      ]);
    },
  });
  const hasUnsavedChanges =
    connected.some(
      (account) => account.crmSyncEnabled !== selected.includes(account.id),
    );

  return (
    <section className="rounded-2xl border border-neutral-800 bg-neutral-950/60 p-5">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {i18n?.t("crm.settings.title") ?? tx("CRM source settings")}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-neutral-400">
            {i18n?.t("crm.settings.sync_help") ??
              tx("Selected MTProto accounts keep live updates enabled and sync automatically once a day. Manual imports run sequentially.")}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void accounts.refetch()}
          disabled={accounts.isFetching}
        >
          <RefreshCw
            size={16}
            className={accounts.isFetching ? "animate-spin" : ""}
          />
          {i18n?.t("crm.settings.refresh_accounts") ?? tx("Refresh accounts")}
        </Button>
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <div className="min-w-0">
          <label className="mb-2 block text-sm font-medium text-white">
            {i18n?.t("crm.settings.accounts") ?? tx("MTProto accounts")}
          </label>
          <MultiSelect
            value={selected}
            onChange={setSelectedDraft}
            disabled={
              !canEdit || accounts.isLoading || save.isPending || sync.isPending
            }
            options={connected.map((account) => ({
              value: account.id,
              label: account.username
                ? `@${account.username.replace(/^@+/, "")}`
                : account.label,
              icon: (
                <TelegramEntityAvatar
                  imageUrl={account.photoUrl}
                  kind="mtproto"
                  size="xs"
                  alt=""
                />
              ),
            }))}
            placeholder={
              accounts.isLoading
                ? (i18n?.t("crm.settings.loading_accounts") ??
                  tx("Loading accounts…"))
                : (i18n?.t("crm.settings.select_accounts") ??
                  tx("Select MTProto accounts"))
            }
            allSelectedLabel={
              i18n?.t("crm.settings.all_accounts") ?? tx("All connected accounts")
            }
          />
        </div>
      </div>
      {!accounts.isLoading && !connected.length ? (
        <p className="mt-4 text-sm text-amber-300">
          {i18n?.t("crm.settings.no_account") ??
            tx("Connect an MTProto account in Telegram resources first.")}
        </p>
      ) : null}
      {accounts.isError ? (
        <p role="alert" className="mt-4 text-sm text-rose-300">
          {i18n?.t("crm.settings.load_error") ??
            tx("CRM source settings could not be loaded. Refresh and try again.")}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-neutral-800 pt-4">
        <Button type="button" variant="secondary" disabled={!canEdit || save.isPending || sync.isPending || accounts.isLoading || !selected.length}
          onClick={() => sync.mutate("schedules")}>{tx("Refresh scheduled")}</Button>
        <CrmHistoryRepairButton accountIds={savedSelected} disabled={!canEdit || save.isPending || sync.isPending || accounts.isLoading} />
        <Button
          type="button"
          variant="secondary"
          disabled={
            !canEdit ||
            !hasUnsavedChanges ||
            save.isPending ||
            sync.isPending ||
            accounts.isLoading
          }
          onClick={() => save.mutate()}
        >
          <Save size={16} aria-hidden="true" />
          {save.isPending
            ? (i18n?.t("crm.settings.saving") ?? tx("Saving…"))
            : (i18n?.t("crm.settings.save") ?? tx("Save settings"))}
        </Button>
        <Button
          type="button"
          disabled={
            !canEdit ||
            save.isPending ||
            sync.isPending ||
            accounts.isLoading ||
            !selected.length
          }
          onClick={() => sync.mutate("all")}
        >
          <RefreshCw
            size={16}
            className={sync.isPending ? "animate-spin" : ""}
          />
          {sync.isPending
            ? (i18n?.t("crm.settings.syncing") ?? tx("Syncing…"))
            : hasUnsavedChanges
              ? (i18n?.t("crm.settings.save_sync") ?? tx("Save and sync"))
              : (i18n?.t("crm.settings.sync") ?? tx("Sync now"))}
        </Button>
      </div>
      {save.error ? (
        <p className="mt-3 text-sm text-rose-300">
          {i18n?.t("crm.settings.save_error") ??
            tx("CRM sources could not be saved.")}
        </p>
      ) : null}
      {sync.data ? <p role="status" className="mt-3 text-sm text-neutral-300">{sync.data}</p> : null}
      {sync.error ? (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {(sync.error instanceof Error && sync.error.message) || i18n?.t("crm.settings.sync_error") ||
            tx("Conversation sync failed. You can safely retry it.")}
        </p>
      ) : null}
    </section>
  );
}
