"use client";

import type { OperationsNotificationItem } from "@telegram-system/shared";
import { AlertTriangle, ArrowUpRight, BellRing, ChevronRight, FileText, MessageCircle, Send, Smartphone, Sparkles } from "lucide-react";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import Link from "@/components/navigation/link";
import { formatDateTime } from "@/lib/date-format";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { useI18n } from "@/providers/i18n-provider";
import { notificationCopy } from "./v2/notification-copy";

export function NotificationRow({
  notification,
  russian,
  onOpen,
}: {
  notification: OperationsNotificationItem;
  russian?: boolean;
  onOpen: (notification: OperationsNotificationItem) => void;
}) {
  const copy = notificationCopy(russian);
  const unread = !notification.readAt;
  const critical = notification.type === "TELEGRAM_ACCOUNT_REAUTH_REQUIRED";
  if (useIsV2()) {
    const source = notification.presentation;
    const chat = source?.kind === "crm-message" ? source : null;
    const account = source?.kind === "telegram-account" ? source.label : null;
    const title = critical
      ? copy.types.TELEGRAM_ACCOUNT_REAUTH_REQUIRED ?? notification.title
      : chat?.senderName || notification.title;
    const description = critical && account ? `${account} · ${copy.reconnectQr}` : notification.body;
    const [Icon, tone] = rowIcon(notification);
    const fallback = <span className={`grid size-full place-items-center rounded-full ${tone}`}><Icon size={18} aria-hidden /></span>;
    return (
      <Link href={notification.targetUrl} onClick={() => onOpen(notification)}
        aria-description={description}
        aria-label={unread ? `${copy.unread} ${title}` : title}
        className="mx-3 flex items-center gap-3 border-b border-neutral-800 px-1 py-3 hover:bg-neutral-900 focus-visible:outline-2">
        <div className="relative size-11 shrink-0">
          {source?.avatarUrl ? (
            <TelegramEntityAvatar imageUrl={source.avatarUrl} alt={account || title} fallback={fallback}
              kind={chat ? "person" : "mtproto"} size="md" />
          ) : fallback}
          {critical && (
            <span role="img" aria-label={copy.reconnect}
              className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-rose-600 text-white ring-2 ring-neutral-950">
              <AlertTriangle size={13} aria-hidden />
            </span>
          )}
        </div>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[15px] font-[640]">
            {unread && <span title={copy.unread} aria-hidden className="size-2 shrink-0 rounded-full bg-blue-500" />}
            <span className={critical ? "truncate text-rose-300" : "truncate"}>{title}</span>
            {chat && chat.messageCount > 1 && <span className="shrink-0 text-xs text-neutral-500">{copy.messages(chat.messageCount)}</span>}
          </span>
          <span className="block truncate text-[13px] text-neutral-500">{description}</span>
        </span>
        <ChevronRight size={16} aria-hidden className="shrink-0 text-neutral-500" />
      </Link>
    );
  }
  const typeLabel = notification.type === "CRM_AI_LEAD_QUALIFIED" || notification.type === "SYSTEM_TEST" || notification.type === "CHANNEL_POSTS_REMINDER"
    ? <NewNotificationTypeLabel type={notification.type} /> : copy.types[notification.type];
  const lowPriority = notification.priority === "LOW";
  const crmMessage =
    notification.presentation?.kind === "crm-message"
      ? notification.presentation
      : null;
  const telegramAccount =
    notification.presentation?.kind === "telegram-account"
      ? notification.presentation
      : null;
  return (
    <Link
      href={notification.targetUrl}
      onClick={() => onOpen(notification)}
      aria-label={`${unread ? `${copy.unread} ` : ""}${notification.title}`}
      className={`group block border-b border-neutral-800/80 px-4 py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
        unread
          ? critical
            ? "bg-rose-950/25 hover:bg-rose-950/35"
            : "bg-blue-950/20 hover:bg-blue-950/30"
          : "hover:bg-neutral-900"
      } ${lowPriority ? "opacity-75" : ""}`}
    >
      <div className="flex items-start gap-3">
        {crmMessage ? (
          <TelegramEntityAvatar
            imageUrl={crmMessage.avatarUrl}
            alt={crmMessage.senderName}
            kind="person"
            size="sm"
          />
        ) : telegramAccount ? (
          <TelegramEntityAvatar
            imageUrl={telegramAccount.avatarUrl}
            alt={telegramAccount.label}
            kind="mtproto"
            size="sm"
          />
        ) : (
          <span
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
              critical
                ? "border-rose-700/80 bg-rose-950/50 text-rose-300"
                : "border-neutral-700 bg-neutral-900 text-neutral-300"
            }`}
          >
            {notification.priority === "HIGH" ? (
              <AlertTriangle size={16} aria-hidden="true" />
            ) : (
              <BellRing size={15} aria-hidden="true" />
            )}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
            {notification.priority === "HIGH" ? (
              <span
                className={`rounded border px-1.5 py-0.5 ${
                  critical
                    ? "border-rose-700/80 bg-rose-950/50 text-rose-200"
                    : "border-amber-800/80 bg-amber-950/35 text-amber-300"
                }`}
              >
                {critical ? copy.reconnect : copy.high}
              </span>
            ) : null}
            {notification.priority === "LOW" ? (
              <span className="rounded border border-neutral-700 px-1.5 py-0.5 text-neutral-500">
                {copy.low}
              </span>
            ) : null}
            <span>{typeLabel}</span>
          </span>
          <span className="mt-1 flex items-start gap-2">
            {unread ? (
              <span
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${critical ? "bg-rose-400" : "bg-blue-400"}`}
              />
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
                <span className="truncate">
                  {crmMessage?.senderName ?? telegramAccount?.label ?? notification.title}
                </span>
                {crmMessage && crmMessage.messageCount > 1 ? (
                  <span className="shrink-0 rounded-full border border-blue-800 bg-blue-950/40 px-1.5 py-0.5 text-[10px] text-blue-200">
                    {copy.messages(crmMessage.messageCount)}
                  </span>
                ) : null}
              </span>
              <span className="mt-0.5 block text-sm leading-5 text-neutral-400">
                {notification.body}
              </span>
            </span>
            <ArrowUpRight
              size={14}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-neutral-600 transition group-hover:text-neutral-300"
            />
          </span>
          <span className="mt-1.5 flex items-center gap-2 text-xs text-neutral-600">
            {unread ? <span className="text-blue-300">{copy.unread}</span> : null}
            <time dateTime={notification.createdAt}>
              {formatDateTime(notification.createdAt)}
            </time>
          </span>
        </span>
      </div>
    </Link>
  );
}

function NewNotificationTypeLabel({ type }: { type: "CRM_AI_LEAD_QUALIFIED" | "SYSTEM_TEST" | "CHANNEL_POSTS_REMINDER" }) {
  const { t } = useI18n();
  return <>{t(type === "CHANNEL_POSTS_REMINDER" ? "channelReminders.notificationType" : type === "SYSTEM_TEST" ? "notifications.types.pushTest" : "notifications.types.aiLeadQualified")}</>;
}

function rowIcon({ type, priority }: OperationsNotificationItem) {
  if (type === "TELEGRAM_ACCOUNT_REAUTH_REQUIRED") return [Smartphone, "bg-rose-950 text-rose-300"] as const;
  if (priority === "HIGH") return [AlertTriangle, "bg-amber-950 text-amber-300"] as const;
  if (type === "CHANNEL_POSTS_REMINDER") return [FileText, "bg-blue-950 text-blue-300"] as const;
  if (type === "AI_POSTING_AUTOPILOT") return [Sparkles, "bg-violet-950 text-violet-300"] as const;
  if (type === "CRM_MESSAGE_RECEIVED") return [Send, "bg-violet-950 text-violet-300"] as const;
  return [type.startsWith("CRM_") ? MessageCircle : BellRing, "bg-sky-950 text-sky-300"] as const;
}
