"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Check,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type {
  TelegramChannelSourceHealth,
  TelegramChannelSystemBotConnection,
} from "@telegram-system/shared";
import { Button, Modal } from "@/components/ui/primitives";
import type { TelegramChannel } from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { formatDateTime } from "@/lib/date-format";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWindowText, type WindowText } from "./use-window-text";
import { useUiText } from "@/i18n/ui-text";

const unverifiedConnection: TelegramChannelSystemBotConnection = {
  connected: false,
  status: "UNVERIFIED",
  botUsername: null,
  lastCheckedAt: null,
  requiredPermission: "POST_MESSAGES",
};

export function ChannelSystemBotBadge({
  connection,
}: {
  connection?: TelegramChannelSystemBotConnection;
}) {
  const tx = useUiText();
  const status = connection?.status ?? "UNVERIFIED";
  const connected = status === "CONNECTED";
  const unverified = status === "UNVERIFIED";
  const label = connected
    ? "Bot connected"
    : unverified
      ? "Bot not checked"
      : status === "MISSING_POST_PERMISSION"
        ? "No post rights"
        : "Bot not connected";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium leading-4 ${connected ? "border-emerald-900/90 bg-emerald-950/60 text-emerald-300" : unverified ? "border-amber-900/80 bg-amber-950/40 text-amber-300" : "border-rose-900/80 bg-rose-950/40 text-rose-300"}`}
    >
      {connected ? (
        <ShieldCheck size={11} aria-hidden="true" />
      ) : (
        <ShieldAlert size={11} aria-hidden="true" />
      )}
      {tx(label)}
    </span>
  );
}

export function ChannelStatusBadges({
  connection,
  archived,
  statsHealth,
  showBot = true,
}: {
  connection?: TelegramChannelSystemBotConnection;
  archived: boolean;
  statsHealth?: TelegramChannelSourceHealth;
  showBot?: boolean;
}) {
  const tx = useUiText();
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <>
      {showBot ? <ChannelSystemBotBadge connection={connection} /> : null}
      {statsHealth?.autoSyncEnabled && statsHealth.isStale ? (
        <span className="inline-flex rounded border border-amber-700/70 bg-amber-950/25 px-2 py-0.5 text-xs text-amber-200">
          {ru ? "Данные устарели" : "Data stale"}
        </span>
      ) : null}
      {archived ? (
        <span className="inline-flex rounded border border-amber-700/70 bg-amber-950/25 px-2 py-0.5 text-xs text-amber-200">
          {tx("Archived")}
        </span>
      ) : null}
    </>
  );
}

function connectionCopy(connection: TelegramChannelSystemBotConnection, { say }: WindowText) {
  if (connection.connected) {
    return {
      title: say("channelWindows.botConfirmed"),
      description:
        say("channelWindows.botConfirmedHint"),
    };
  }
  if (connection.status === "MISSING_POST_PERMISSION") {
    return {
      title: say("channelWindows.botNoPost"),
      description:
        say("channelWindows.botNoPostHint"),
    };
  }
  if (connection.status === "NOT_CONFIGURED") {
    return {
      title: say("channelWindows.botUnavailable"),
      description:
        say("channelWindows.botUnavailableHint"),
    };
  }
  return {
    title: say("channelWindows.botUnconfirmed"),
    description:
      say("channelWindows.botUnconfirmedHint"),
  };
}

export function ChannelSystemBotAccessModal({
  channel,
  onClose,
  embedded = false,
  onPendingChange,
  footerContainer,
}: {
  channel: TelegramChannel;
  onClose: () => void;
  embedded?: boolean;
  onPendingChange?: (pending: boolean) => void;
  /** Embedded mode: the parent Modal footer slot that receives the actions. */
  footerContainer?: HTMLElement | null;
}) {
  const tx = useUiText();
  const text = useWindowText();
  const { say, locale } = text;
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const [verifiedConnection, setVerifiedConnection] =
    useState<TelegramChannelSystemBotConnection | null>(null);
  const connection =
    verifiedConnection ??
    channel.preview?.systemBotConnection ??
    unverifiedConnection;
  const copy = connectionCopy(connection, text);
  const botUsername = connection.botUsername?.replace(/^@/, "") || null;
  const verify = useMutation({
    mutationFn: () => telegramChannelsApi.checkSystemBotAccess(channel.id),
    onSuccess: async (result) => {
      setVerifiedConnection(result);
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.lists(),
      });
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.cardLists(),
      });
    },
    onError: () =>
      pushToast(say("channelWindows.botUnreachable"), "error"),
  });

  const checking = verify.isPending;
  useEffect(() => {
    onPendingChange?.(checking);
    return () => onPendingChange?.(false);
  }, [checking, onPendingChange]);

  const footer = (
    <div className="flex flex-wrap justify-end gap-2">
      {botUsername && !connection.connected ? (
        <a
          href={`https://t.me/${encodeURIComponent(botUsername)}?startchannel&admin=post_messages`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-neutral-700 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-600"
        >
          <ExternalLink size={16} aria-hidden="true" />
          {say("channelWindows.addInTelegram")}
        </a>
      ) : null}
      <Button
        type="button"
        onClick={() => verify.mutate()}
        disabled={verify.isPending}
      >
        <RefreshCw
          size={16}
          className={verify.isPending ? "animate-spin" : ""}
          aria-hidden="true"
        />
        {verify.isPending ? say("channelWindows.checking") : say("channelWindows.checkConnection")}
      </Button>
    </div>
  );

  const content = (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-950/60 p-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-sky-900/80 bg-sky-950/50 text-sky-300">
          <Bot size={21} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-white">{tx("Nexeloq Bot")}</p>
          <p className="truncate text-sm text-neutral-400">
            {botUsername ? `@${botUsername}` : say("channelWindows.publishingBot")}
          </p>
        </div>
      </div>

      <div
        aria-live="polite"
        className={`rounded-xl border p-4 ${connection.connected ? "border-emerald-900/80 bg-emerald-950/25" : "border-amber-900/70 bg-amber-950/20"}`}
      >
        <div className="flex items-start gap-3">
          {connection.connected ? (
            <CheckCircle2
              className="mt-0.5 shrink-0 text-emerald-400"
              size={20}
            />
          ) : (
            <ShieldAlert className="mt-0.5 shrink-0 text-amber-400" size={20} />
          )}
          <div>
            <p className="font-medium text-white">{copy.title}</p>
            <p className="mt-1 text-sm leading-5 text-neutral-300">
              {copy.description}
            </p>
            {connection.lastCheckedAt ? (
              <p className="mt-2 text-xs text-neutral-500">
                {say("channelWindows.lastChecked", { date: formatDateTime(connection.lastCheckedAt, locale) })}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {!connection.connected && connection.status !== "NOT_CONFIGURED" ? (
        <div className="rounded-xl border border-neutral-800 p-4">
          <p className="font-medium text-white">{say("channelWindows.howToConnect")}</p>
          <ol className="mt-3 space-y-3 text-sm text-neutral-300">
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs font-semibold">
                1
              </span>
              {say("channelWindows.connectStep1")}
            </li>
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs font-semibold">
                2
              </span>
              {say("channelWindows.connectStep2", { bot: botUsername ? `@${botUsername}` : "Nexeloq Bot" })}
            </li>
            <li className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-950 text-xs font-semibold text-blue-300">
                3
              </span>
              <span>
                {say("channelWindows.connectStep3")}{" "}
                <strong className="text-white">{tx("Post Messages")}</strong>{say("channelWindows.connectStep3Rest")}
              </span>
            </li>
          </ol>
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-blue-900/70 bg-blue-950/30 px-3 py-2 text-sm text-blue-200">
            <Check size={16} className="shrink-0" aria-hidden="true" />
            {say("channelWindows.neverNeeds")}
          </div>
        </div>
      ) : null}

      {embedded && footerContainer === undefined ? footer : null}
      {embedded && footerContainer ? createPortal(footer, footerContainer) : null}
    </div>
  );
  return embedded ? (
    content
  ) : (
    <Modal
      open
      onClose={onClose}
      title={say("channelWindows.botConnection")}
      size="sm"
      loading={verify.isPending}
      footer={footer}
    >
      {content}
    </Modal>
  );
}
