"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ErrorState,
  Button,
  FormField,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { useAppToast } from "@/providers/toast-provider";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useWindowText } from "./use-window-text";
import { telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";

export function TelegramInviteLinkMaintenanceModal({
  channelId,
  open,
  onClose,
  onAssignments,
}: {
  channelId: string;
  open: boolean;
  onClose: () => void;
  onAssignments: (assignments: Record<string, unknown>) => void;
}) {
  const { say } = useWindowText();
  const client = useQueryClient();
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const { pushToast } = useAppToast();
  const sources = useQuery({
    queryKey: [...telegramChannelKeys.sources(), channelId],
    queryFn: () => telegramChannelsApi.sources(channelId),
    enabled: open,
    staleTime: 30_000,
  });
  const accounts = useMemo(
    () => [
      ...new Map(
        (sources.data ?? [])
          .filter(
            (source) =>
              source.sourceType === "MTPROTO" &&
              source.permissions.canManageInviteLinks,
          )
          .map((source) => [source.sourceId, source]),
      ).values(),
    ],
    [sources.data],
  );
  const accountId = accounts.some(
    (account) => account.sourceId === selectedAccountId,
  )
    ? selectedAccountId
    : (accounts[0]?.sourceId ?? "");
  const refresh = useMutation({
    mutationFn: () =>
      telegramChannelsApi.refreshInactiveInviteLinks(channelId, accountId),
    onSuccess: async (next) => {
      onAssignments(next.assignments);
      pushToast(
        [
          say("channelWindows.linksChecked", { checked: next.checkedLinks, replaced: next.replacedLinks }),
          next.unavailableLinks ? say("channelWindows.linksUnverified", { count: next.unavailableLinks }) : "",
        ].filter(Boolean).join(" · "),
        next.unavailableLinks ? "info" : "success",
      );
      await Promise.all([
        client.invalidateQueries({
          queryKey: telegramChannelKeys.inviteLinks(channelId),
        }),
        client.invalidateQueries({
          queryKey: telegramChannelKeys.detail(channelId),
        }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.lists() }),
        client.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() }),
        client.invalidateQueries({ queryKey: telegramMessageTemplateKeys.all }),
      ]);
      onClose();
    },
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={say("channelWindows.refreshInactive")}
      size="sm"
      loading={refresh.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {say("channelWindows.close")}
          </Button>
          <Button
            type="button"
            loading={refresh.isPending}
            disabled={!accountId || !accounts.length || sources.isLoading}
            onClick={() => refresh.mutate()}
          >
            {say("channelWindows.checkRefresh")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-neutral-400">
          {say("channelWindows.refreshHint")}
        </p>
        {sources.isError ? (
          <ErrorState
            text={say("channelWindows.accountsFailed")}
            onRetry={() => void sources.refetch()}
          />
        ) : null}
        {!sources.isLoading && !sources.isError && !accounts.length ? (
          <p className="text-sm text-amber-300">
            {say("channelWindows.noLinkAccount")}
          </p>
        ) : null}
        {accounts.length ? (
          <FormField label={say("channelWindows.mtprotoAccount")}>
            <Select
              value={accountId}
              onChange={(event) => setSelectedAccountId(event.target.value)}
            >
              {accounts.map((account) => (
                <option
                  key={account.sourceId}
                  value={account.sourceId}
                  data-icon-fallback={account.displayName}
                >
                  {account.displayName}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
      </div>
    </Modal>
  );
}
