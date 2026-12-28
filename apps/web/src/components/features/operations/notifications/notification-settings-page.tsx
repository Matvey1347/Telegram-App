"use client";

import { useEffect, useRef, useState } from "react";
import { useDeliveryCopy } from "./v2/delivery-copy";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { ConfirmActionModal } from "@/components/ui/confirm-action-modal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, ExternalLink, Link2, Link2Off, RefreshCw, UsersRound } from "lucide-react";
import { ActionMenu, ActionMenuItem } from "@/components/ui/action-menu";
import { AppShell } from "@/components/layout/app-shell";
import {
  ErrorState,
  Card,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { authApi, telegramSystemBotApi } from "@/lib/api";
import { authKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { PublicationNotificationSettings } from "./publication-notification-settings";
import { useNotificationLinkWatch } from "./use-notification-link-watch";
import { useUiLocale, useUiText } from "@/i18n/ui-text";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { SettingRows } from "@/components/ui/v2/setting-rows";

type LinkCode = {
  token: string;
  botUsername: string;
  expiresAt: string;
  botRuntimes?: Array<{
    environment: "LOCAL" | "PRODUCTION";
    username: string | null;
    selected: boolean;
  }>;
};

export function NotificationSettingsPage() {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const isV2 = useIsV2();
  const locale = useUiLocale();
  const copy = useDeliveryCopy();
  const [groupLink, setGroupLink] = useState<LinkCode | null>(null);
  const [accountLink, setAccountLink] = useState<LinkCode | null>(null);
  const t = useOptionalI18n()?.t;
  const [confirmDisconnect, setConfirmDisconnect] = useState<"account" | "group" | null>(null);
  const me = useQuery({ queryKey: authKeys.me(), queryFn: authApi.me });
  const workspaceId = me.data?.workspace.id ?? "";
  const linkWorkspace = useRef(workspaceId);
  useEffect(() => {
    if (!workspaceId) return;
    if (linkWorkspace.current && workspaceId !== linkWorkspace.current) { setGroupLink(null); setAccountLink(null); }
    linkWorkspace.current = workspaceId;
  }, [workspaceId]);
  useNotificationLinkWatch(workspaceId, "group", groupLink);
  useNotificationLinkWatch(workspaceId, "account", accountLink);
  const canManage =
    me.data?.workspace.access?.isOwner === true ||
    me.data?.workspace.role === "owner" ||
    me.data?.workspace.role === "admin";
  const group = useQuery({
    queryKey: telegramSystemBotKeys.notificationGroup(workspaceId),
    queryFn: telegramSystemBotApi.notificationGroup,
    enabled: !!workspaceId && canManage,
  });
  const account = useQuery({
    queryKey: telegramSystemBotKeys.notificationAccount(workspaceId),
    queryFn: telegramSystemBotApi.notificationAccount,
    enabled: !!workspaceId && canManage,
  });
  const refreshGroup = () =>
    queryClient.invalidateQueries({
      queryKey: telegramSystemBotKeys.notificationGroup(workspaceId),
      exact: true,
    });
  const refreshAccount = () =>
    queryClient.invalidateQueries({
      queryKey: telegramSystemBotKeys.notificationAccount(workspaceId),
      exact: true,
    });
  const groupLinkMutation = useMutation({
    mutationFn: telegramSystemBotApi.createNotificationGroupLink,
    onSuccess: setGroupLink,
  });
  const accountLinkMutation = useMutation({
    mutationFn: telegramSystemBotApi.createNotificationAccountLink,
    onSuccess: setAccountLink,
  });
  const disconnectGroup = useMutation({
    mutationFn: telegramSystemBotApi.disconnectNotificationGroup,
    onSuccess: async () => {
      setGroupLink(null);
      await refreshGroup();
    },
  });
  const disconnectAccount = useMutation({
    mutationFn: telegramSystemBotApi.disconnectNotificationAccount,
    onSuccess: async () => {
      setAccountLink(null);
      await refreshAccount();
    },
  });

  const publications = workspaceId && (
      <PublicationNotificationSettings
        key={workspaceId}
        workspaceId={workspaceId}
        groupName={group.data?.connected ? group.data.chatTitle : undefined}
        botUsername={group.data?.botUsername}
        accountName={account.data?.connected
          ? account.data.displayName || account.data.telegramUsername?.replace(/^@?/, "@")
          : undefined}
      />
    );
  const botCard = (
    <Card className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-white">
          {tx("Nexeloq system bot")}
        </h2>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-neutral-400">
          {tx("The bot runs in the environment of this API. The personal recipient and the group below are separate workspace settings. They are not tied to the administrator who has this page open.")}
        </p>
      </div>
      <div className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
          {tx("Bot of this environment")}
        </p>
        <p className="mt-2 text-base font-semibold text-white">
          {group.data?.botUsername ? (
            <a
              href={`https://t.me/${group.data.botUsername}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-blue-300 hover:text-blue-200"
            >
              @{group.data.botUsername} <ExternalLink size={14} />
            </a>
          ) : (
            tx("The system bot is not set up")
          )}
        </p>
      </div>
    </Card>
  );
  const accountCard = (
    <Card className="min-w-0 space-y-3">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-neutral-500">
            <Bot size={15} aria-hidden /> {tx("Personal notifications")}
          </p>
          <h2 className="mt-2 flex items-center gap-2 truncate text-base font-semibold text-white">
            {account.data?.connected && <TelegramEntityAvatar imageUrl={account.data.photoUrl} kind="person" alt={account.data.displayName || tx("Telegram")} size="sm" />}
            {account.isLoading
              ? tx("Loading…")
              : account.data?.connected
                ? account.data.displayName ||
                  account.data.telegramUsername?.replace(/^/, "@") ||
                  tx("Telegram account connected")
                : tx("No account connected")}
          </h2>
          <p className="mt-1 text-sm text-neutral-400">
            {account.data?.connected
              ? tx("The bot sends messages for the whole workspace to this account.")
              : tx("Connect the Telegram account that should receive personal notifications from the bot.")}
          </p>
        </div>
        <ActionMenu label={tx("Notification account actions")}>
          <ActionMenuItem
            icon={<Link2 size={16} />}
            disabled={accountLinkMutation.isPending}
            onClick={() => accountLinkMutation.mutate()}
          >
            {account.data?.connected
              ? tx("Change account")
              : tx("Connect account")}
          </ActionMenuItem>
          <ActionMenuItem
            icon={<RefreshCw size={16} />}
            disabled={account.isFetching}
            onClick={() => void account.refetch()}
          >
            {tx("Refresh status")}
          </ActionMenuItem>
          {account.data?.connected ? (
            <ActionMenuItem
              icon={<Link2Off size={16} />}
              danger
              disabled={disconnectAccount.isPending}
              onClick={() => setConfirmDisconnect("account")}
            >
              {tx("Disconnect account")}
            </ActionMenuItem>
          ) : null}
        </ActionMenu>
      </header>
      {account.isError ? (
        <ErrorState text={tx("Could not load the notification account. Refresh the status.")} />
      ) : null}
      {accountLink ? (
        <div className="space-y-2 rounded-lg border border-blue-900/70 bg-blue-950/20 p-3">
          <p className="text-sm text-neutral-200">
            {tx("Open the bot from the account that should receive notifications. The recipient is shared by the whole workspace. Start both bots if you need notifications from dev and production:")}
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              accountLink.botRuntimes?.filter(
                (runtime) => runtime.username,
              ) ?? [
                {
                  environment: "LOCAL" as const,
                  username: accountLink.botUsername,
                  selected: true,
                },
              ]
            ).map((runtime) => (
              <a
                key={runtime.environment}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-500"
                href={`https://t.me/${runtime.username}?start=workspace_notify_${accountLink.token}`}
                target="_blank"
                rel="noreferrer"
              >
                {runtime.environment === "LOCAL"
                  ? tx("Open the dev bot")
                  : tx("Open the production bot")}
                <ExternalLink size={15} />
              </a>
            ))}
          </div>
          <p className="text-xs text-neutral-500">
            {tx("The link works until {date}. The status updates by itself after you start the bot.", { date: new Date(accountLink.expiresAt).toLocaleString(locale) })}
          </p>
        </div>
      ) : null}
      {accountLinkMutation.isError || disconnectAccount.isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {tx("Could not change the notification account. Check that the bot is available and try again.")}
        </p>
      ) : null}
    </Card>
  );
  const groupCard = (
    <Card className="min-w-0 space-y-3">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-neutral-500">
            <UsersRound size={15} aria-hidden /> {tx("Group notifications")}
          </p>
          <h2 className="mt-2 flex items-center gap-2 truncate text-base font-semibold text-white">
            {group.data?.connected && <TelegramEntityAvatar imageUrl={group.data.photoUrl} kind="channel" alt={group.data.chatTitle || tx("Telegram")} size="sm" />}
            {group.isLoading
              ? tx("Loading…")
              : group.data?.connected
                ? group.data.chatTitle || tx("Telegram group connected")
                : tx("No group connected")}
          </h2>
          <p className="mt-1 text-sm text-neutral-400">
            {tx("This group receives the notifications set to “To the Telegram group”.")}
          </p>
        </div>
        <ActionMenu label={tx("Notification group actions")}>
          <ActionMenuItem
            icon={<Link2 size={16} />}
            disabled={groupLinkMutation.isPending}
            onClick={() => groupLinkMutation.mutate()}
          >
            {group.data?.connected
              ? tx("Change group")
              : tx("Connect group")}
          </ActionMenuItem>
          <ActionMenuItem
            icon={<RefreshCw size={16} />}
            disabled={group.isFetching}
            onClick={() => void group.refetch()}
          >
            {tx("Refresh status")}
          </ActionMenuItem>
          {group.data?.connected ? (
            <ActionMenuItem
              icon={<Link2Off size={16} />}
              danger
              disabled={disconnectGroup.isPending}
              onClick={() => setConfirmDisconnect("group")}
            >
              {tx("Disconnect group")}
            </ActionMenuItem>
          ) : null}
        </ActionMenu>
      </header>
      {group.isError ? (
        <ErrorState text={tx("Could not load the group. Refresh the status.")} />
      ) : null}
      {groupLink ? (
        <div className="space-y-2 rounded-lg border border-blue-900/70 bg-blue-950/20 p-3">
          <p className="text-sm text-neutral-200">
            {tx("Add the bots of both environments to the group if it should receive messages from dev and production. Send the connect command to the bot of this environment:")}
          </p>
          <p className="text-xs text-neutral-400">
            {groupLink.botRuntimes
              ?.filter((runtime) => runtime.username)
              .map(
                (runtime) =>
                  `@${runtime.username} (${runtime.environment})`,
              )
              .join(" · ") || `@${groupLink.botUsername}`}
          </p>
          <code className="block select-all break-all rounded-lg bg-neutral-950 p-2 text-sm text-blue-200">
            /connect_workspace@{groupLink.botUsername} {groupLink.token}
          </code>
          <p className="text-xs text-neutral-500">
            {tx("The code works until {date}. The status updates by itself after the command.", { date: new Date(groupLink.expiresAt).toLocaleString(locale) })}
          </p>
        </div>
      ) : null}
      {groupLinkMutation.isError || disconnectGroup.isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {tx("Could not change the notification group. Check that the bot is available and try again.")}
        </p>
      ) : null}
    </Card>
  );

  return (
    <AppShell>
      <div className="min-w-0 space-y-5">
        <PageHeader
          title={copy.title}
          subtitle={isV2 ? copy.hint : tx("Set up how notifications are delivered and connect recipients in Telegram.")}
        />
        {me.isLoading ? (
          <LoadingState />
        ) : me.isError ? (
          <ErrorState text={tx("Could not load the workspace settings.")} onRetry={() => void me.refetch()} />
        ) : !canManage ? (
          <p role="alert" className="text-sm text-rose-300">
            {tx("Only workspace owners and administrators can manage notification settings.")}
          </p>
        ) : (
          isV2 ? (
            <div className="max-w-3xl space-y-4">
              {publications}
              <SettingRows rows={[{
                id: "telegram", title: copy.connections,
                content: <div className="space-y-4">{accountCard}{groupCard}{botCard}</div>,
              }]} />
            </div>
          ) : (
          <div className="space-y-4">
            {publications}
            {botCard}

            <div className="grid min-w-0 gap-4 xl:grid-cols-2">
              {accountCard}

              {groupCard}
            </div>
          </div>
          )
        )}
      </div>
      <ConfirmActionModal
        open={confirmDisconnect !== null}
        onClose={() => setConfirmDisconnect(null)}
        entityName={confirmDisconnect === "group"
          ? (t?.("common.confirm.disconnectGroup.question") ?? tx("disconnect the notification group"))
          : (t?.("common.confirm.disconnectAccount.question") ?? tx("disconnect the notification account"))}
        label={confirmDisconnect === "group"
          ? (t?.("common.confirm.disconnectGroup.label") ?? tx("Disconnect group"))
          : (t?.("common.confirm.disconnectAccount.label") ?? tx("Disconnect account"))}
        description={t?.("common.confirm.disconnectNotifications.description") ?? tx("Notifications stop until you connect a recipient again.")}
        onConfirm={() =>
          confirmDisconnect === "group"
            ? disconnectGroup.mutateAsync()
            : disconnectAccount.mutateAsync()
        }
      />
    </AppShell>
  );
}
