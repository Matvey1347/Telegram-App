"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmAccountCapabilities } from "@telegram-system/shared";
import type { TelegramUserAccount } from "@/lib/api";
import { authApi, telegramUserAccountsApi } from "@/lib/api";
import { Modal, ToggleRow } from "@/components/ui/primitives";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { authKeys, telegramAccountKeys, telegramChannelKeys } from "@/lib/query-keys";
import { crmPermissions } from "@/components/features/growth/ad-sales/crm/crm-permissions";
import { useUiText } from "@/i18n/ui-text";

export function TelegramCrmAccountCapabilitiesModal({
  account,
  open,
  onClose,
}: {
  account: TelegramUserAccount;
  open: boolean;
  onClose: () => void;
}) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
    enabled: open,
  });
  const permissions = crmPermissions(me.data?.workspace.access);
  const hasCrmView = permissions.canViewOwn || permissions.canViewAll;
  const capabilities = useQuery({
    queryKey: telegramCrmKeys.accountCapabilities(account.id),
    queryFn: ({ signal }) =>
      telegramCrmApi.getAccountCapabilities(account.id, signal),
    enabled: open && account.status === "connected" && hasCrmView,
    initialData: {
      accountId: account.id,
      crmSyncEnabled: account.crmSyncEnabled,
      crmSendEnabled: account.crmSendEnabled,
      mtprotoPublishingEnabled: account.mtprotoPublishingEnabled,
      isPreferredInviteLinkAccount: account.isPreferredInviteLinkAccount,
    },
  });
  const update = useMutation({
    mutationFn: (payload: Partial<Omit<CrmAccountCapabilities, "accountId">>) =>
      telegramCrmApi.updateAccountCapabilities(account.id, payload),
    onSuccess: (next, changes) => {
      queryClient.setQueryData(
        telegramCrmKeys.accountCapabilities(account.id),
        next,
      );
      queryClient.setQueryData<TelegramUserAccount[]>(
        telegramAccountKeys.accounts(),
        (current = []) =>
          current.map((item) =>
            item.id === account.id
              ? { ...item, ...next }
              : changes.isPreferredInviteLinkAccount === true
                ? { ...item, isPreferredInviteLinkAccount: false }
                : item,
          ),
      );
      if (changes.isPreferredInviteLinkAccount !== undefined) {
        if (next.isPreferredInviteLinkAccount) {
          const accounts = queryClient.getQueryData<TelegramUserAccount[]>(telegramAccountKeys.accounts()) ?? [];
          for (const item of accounts) {
            if (item.id !== account.id) queryClient.setQueryData<CrmAccountCapabilities>(
              telegramCrmKeys.accountCapabilities(item.id),
              (previous) => previous ? { ...previous, isPreferredInviteLinkAccount: false } : previous,
            );
          }
        }
        void queryClient.invalidateQueries({ queryKey: telegramChannelKeys.sources() });
      }
    },
  });
  const priorityUpdate = useMutation({
    mutationFn: (isPriorityPublisher: boolean) =>
      telegramUserAccountsApi.update(account.id, { isPriorityPublisher }),
    onSuccess: async (next) => {
      queryClient.setQueryData<TelegramUserAccount[]>(
        telegramAccountKeys.accounts(),
        (current = []) =>
          current.map((item) => ({
            ...item,
            isPriorityPublisher:
              item.id === account.id
                ? Boolean(next.isPriorityPublisher)
                : next.isPriorityPublisher ? false : item.isPriorityPublisher,
            ...(item.id === account.id ? { mtprotoPublishingEnabled: next.mtprotoPublishingEnabled } : {}),
          })),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: telegramChannelKeys.selects() }),
        queryClient.invalidateQueries({ queryKey: telegramChannelKeys.publishingCapabilities() }),
      ]);
    },
  });
  const values = capabilities.data;
  const access = me.data?.workspace.access;
  const canManageAllAccounts = Boolean(access?.isOwner || access?.permissionKeys.includes("mtproto.manageAny"));
  const editable = permissions.canEditAll && canManageAllAccounts;
  const canEditPriority = canManageAllAccounts;
  const pending = update.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx("Settings · {account}", { account: accountDisplayName(account) })}
      size="md"
      loading={update.isPending || priorityUpdate.isPending}
    >
      {account.status !== "connected" ? (
        <p className="rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm text-amber-200">
          {tx("Reconnect this Telegram account before changing its capabilities.")}
        </p>
      ) : !hasCrmView && !canManageAllAccounts && me.isSuccess ? (
        <p className="rounded-lg border border-amber-800 bg-amber-950/25 p-3 text-sm text-amber-200">
          {tx("CRM access is not enabled for your workspace role.")}
        </p>
      ) : (
        <div className="space-y-3">
          <ToggleRow
            checked={Boolean(account.isPriorityPublisher)}
            label={tx("Priority publishing account")}
            description={tx("Use this account first for channel publishing. Other eligible accounts remain available as fallback.")}
            disabled={
              !canEditPriority ||
              pending ||
              priorityUpdate.isPending ||
              !account.isActive
            }
            onChange={(checked) => priorityUpdate.mutate(checked)}
          />
          <ToggleRow
            checked={Boolean(values.isPreferredInviteLinkAccount)}
            label={tx("Default account for invite links")}
            disabled={!editable || pending || !account.isActive}
            onChange={(checked) => update.mutate({ isPreferredInviteLinkAccount: checked })}
          />
          {capabilities.error || update.error || priorityUpdate.error ? (
            <p className="text-sm text-rose-300">
              {tx("Account capability could not be saved. Try again.")}
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function accountDisplayName(account: TelegramUserAccount) {
  const username = account.username?.replace(/^@+/, "");
  return username ? `@${username}` : account.label;
}
