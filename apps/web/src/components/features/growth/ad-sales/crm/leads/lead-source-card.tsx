"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Megaphone, Users, Brain, Sparkles, Tag, Repeat2, Info } from "lucide-react";
import type { LeadSourceView } from "@telegram-system/shared";
import { Fragment } from "react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useAppToast } from "@/providers/toast-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button } from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { invalidateLeadResults, leadKeys, patchLeadEntity } from "@/lib/features/growth/lead-discovery-query";
import { leadSafeUrl } from "./lead-utils";
import { LeadSourceStatus } from "./lead-source-status";

export function sourceState(source: LeadSourceView) {
  if (source.lastErrorCode === "LEAD_CHANNEL_MEMBERSHIP_REQUIRED") return { label: "Нет подписки", detail: "Для этого приватного канала подключённый Telegram-аккаунт должен быть участником." };
  if (source.lastErrorCode === "LEAD_BROADCAST_CHANNEL_REQUIRED") return { label: "Не канал", detail: "Эта ссылка ведёт в чат или группу. Поиск настроен на публикации каналов." };
  if (source.lastErrorCode === "LEAD_INVITE_INVALID") return { label: "Ссылка недействительна", detail: "Приглашение истекло или было отозвано. Нужна действующая ссылка на канал." };
  if (source.lastErrorCode === "LEAD_CHANNEL_NOT_FOUND") return { label: "Канал не найден", detail: "Telegram не нашёл канал: его адрес мог измениться." };
  if (source.monitoringState === "ACCESS_LOST") return { label: "Нет доступа", detail: "Telegram не разрешает читать этот канал. Проверьте подписку аккаунта." };
  if (source.lastErrorCode === "LEAD_RESOLVED_CHANNEL_NOT_APPROVED") return { label: "Ожидает подключения", detail: "Доступ найден; требуется завершить настройку источника." };
  if (!source.accountId || !source.channelId) return { label: "Не подключён", detail: "Требуется подключение Telegram и проверка доступа." };
  if (source.monitoringState === "DISABLED") return { label: "Отключён", detail: "Поиск в этом источнике выключен." };
  if (source.accessType === "PUBLIC_CHANNEL") return { label: "Проверка вручную", detail: "Аккаунт не подписан. Кнопка «Обновить» проверяет последние публикации." };
  if (source.monitoringState === "ACTIVE") return { label: "Активен", detail: "Новые публикации поступают из Telegram автоматически." };
  return { label: "На паузе", detail: "Автоматическое получение новых публикаций приостановлено." };
}

export function LeadSourceCard({ source, canManage, enabled, onOpenHistory }: {
  source: LeadSourceView;
  canManage: boolean;
  enabled: boolean;
  onOpenHistory?: () => void;
}) {
  const client = useQueryClient();
  const { setProgress } = useAppToast();
  const state = sourceState(source);
  const ru = useOptionalI18n()?.locale !== "en";
  const parts = source.title.split(" · ");
  const channelName = parts.length > 1 ? parts[parts.length - 1] : source.title;
  const topic = parts.length > 1 ? parts.slice(0, -1).join(" · ") : "—";
  const topicParts = topic.split(" · ");
  const TopicIcon = /псих|psych/i.test(topic) ? Brain : /(?:^|\s)(?:ии|ai|ші)(?:\s|$)/i.test(topic) ? Sparkles : Tag;
  const avatar = source.username && /^[a-z][a-z0-9_]{3,31}$/i.test(source.username)
    ? { type: "image" as const, id: source.username, url: `https://t.me/i/userpic/320/${source.username}.jpg` }
    : null;
  const connected = Boolean(source.accountId && source.channelId);
  const mutation = useMutation({
    mutationFn: async () => {
        const id = `lead-refresh:${source.workspaceId}:${source.id}`;
        setProgress({ id, title: "Обновление источника", message: source.title });
        try {
          const result = await leadDiscoveryApi.refreshSources((item, current, total) => {
            void patchLeadEntity(client, leadKeys.sourcesRoot(source.workspaceId), item.source);
            setProgress({ id, title: "Обновление источника", current, total, message: `${item.source.title}: проверено ${item.scanned} · реклама ${item.source.metrics.advertisements} · взаимопиар ${item.source.metrics.mutualPromotions ?? 0} · кандидаты ${item.source.metrics.uniqueCandidates}${item.truncated ? " (500+)" : ""}` });
          }, source.id);
          setProgress({ id, title: result.failed ? "Ошибка обновления" : "Обновление завершено", completed: true, successCount: result.updated, failedCount: result.failed, skippedCount: result.skipped });
          if (result.failed || result.skipped) throw new Error("Source refresh failed");
          return result;
        } catch (error) {
          setProgress({ id, title: "Ошибка обновления", completed: true, failedCount: 1 });
          throw error;
        }
    },
    onSuccess: async () => {
      await invalidateLeadResults(client, source.workspaceId);
    },
    retry: false,
  });
  const url = leadSafeUrl(source.url);
  return <Fragment><tr className="border-b border-neutral-800/80 last:border-0 hover:bg-neutral-900/60">
    <td className="px-4 py-3"><div className="flex min-w-0 items-center gap-3"><IconAvatar icon={avatar} label={channelName} size="sm" className="!rounded-full" decorative /><div className="min-w-0"><h3 className="max-w-72 truncate text-sm font-medium" title={channelName}>{url ? <a href={url} target="_blank" rel="noreferrer" className="hover:text-blue-300">{channelName}</a> : channelName}</h3>{source.username ? <span className="text-xs text-neutral-500">@{source.username}</span> : null}{source.coverageFrom ? <span className="block text-xs text-neutral-500">{ru ? "Покрытие с" : "Coverage from"} {new Date(source.coverageFrom).toLocaleDateString(ru ? "ru-RU" : "en-US")}</span> : null}</div></div></td>
    <td className="px-4 py-3 text-sm"><span className="inline-flex items-center gap-1.5 rounded-md bg-blue-950/60 px-2 py-1 text-blue-300"><TopicIcon size={14} aria-hidden="true" /><span>{topicParts[0]}</span>{topicParts.length > 1 ? <span tabIndex={0} title={topicParts.slice(1).join(" · ")} aria-label={topicParts.slice(1).join(" · ")}><Info size={14} /></span> : null}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Публикации" : "Posts"}><FileText size={16} className="text-neutral-500" />{source.metrics.observedPosts}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Рекламные публикации" : "Advertisements"}><Megaphone size={16} className="text-amber-400" />{source.metrics.advertisements}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Взаимопиар" : "Mutual promotion"}><Repeat2 size={16} className="text-violet-400" />{source.metrics.mutualPromotions ?? "—"}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Кандидаты" : "Candidates"}><Users size={16} className="text-blue-400" />{source.metrics.uniqueCandidates}</span></td>
    <td className="px-4 py-3"><span title={state.detail}><LeadSourceStatus active={state.label === "Активен"}>{ru ? state.label : state.label === "Активен" ? "Active" : source.monitoringState === "PAUSED" ? "Paused" : source.monitoringState === "ACCESS_LOST" ? "No access" : "Inactive"}</LeadSourceStatus></span></td>
    <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-400">{source.lastObservedAt ? new Date(source.lastObservedAt).toLocaleString(ru ? "ru-RU" : "en-US") : "—"}<span className="mt-1 block">{ru ? "Покрытие" : "Coverage"}: {source.coverageFrom ? new Date(source.coverageFrom).toLocaleDateString(ru ? "ru-RU" : "en-US") : "—"} – {source.coverageTo ? new Date(source.coverageTo).toLocaleDateString(ru ? "ru-RU" : "en-US") : "—"}</span></td>
    <td className="px-4 py-3"><div className="flex flex-wrap items-center justify-end gap-1">
      {source.type === "TELEGRAM_CHANNEL" ? <Button type="button" variant="secondary" className="!min-h-8 !px-2 !py-1 !text-xs" aria-label={ru ? `История за 90 дней: ${source.title}` : `90-day history: ${source.title}`} aria-haspopup="dialog" disabled={!onOpenHistory} onClick={onOpenHistory}>{ru ? "История за 90 дней" : "90-day history"}</Button> : null}
      {canManage ? <>
        <Button disabled={!enabled || !connected || mutation.isPending} onClick={() => mutation.mutate()} className="!min-h-8 !px-2 !py-1 !text-xs">{mutation.isPending ? (ru ? "Проверяем…" : "Checking…") : (ru ? "Обновить" : "Refresh")}</Button>
      </> : null}</div></td></tr>
    {mutation.isError ? <tr><td colSpan={9} className="px-4 py-3">
    {mutation.isError ? <p role="alert" className="mt-2 text-xs text-amber-200">Не удалось обновить источник. Проверьте доступ аккаунта к каналу и повторите.</p> : null}
    </td></tr> : null}
  </Fragment>;
}
