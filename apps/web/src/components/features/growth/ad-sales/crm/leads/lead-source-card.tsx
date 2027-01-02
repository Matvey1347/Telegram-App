"use client";
import { FileText, Megaphone, Users, Brain, Sparkles, Tag, Repeat2, Info } from "lucide-react";
import type { LeadSourceView } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { useModalAction } from "@/hooks/use-modal-action";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button } from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { leadSafeUrl } from "./lead-utils";
import { LeadSourceStatus } from "./lead-source-status";
import { useUiText } from "@/i18n/ui-text";

/** Places of the client search agent have no Telegram connection, and do not need one. */
function agentState(source: LeadSourceView) {
  if (source.monitoringState === "DISABLED") return { label: "Turned off", detail: "Search in this source is turned off." };
  return source.searchNextAt
    ? { label: "Checked by the agent", detail: "The client search agent found this place and comes back to it by itself.", active: true }
    : { label: "Agent finds", detail: "Clients the agent found in places it does not keep as separate sources." };
}

export function sourceState(source: LeadSourceView): { label: string; detail: string; active?: boolean } {
  if (source.lastErrorCode === "LEAD_CHANNEL_MEMBERSHIP_REQUIRED") return { label: "Not subscribed", detail: "For this private channel the connected Telegram account must be a member." };
  if (source.lastErrorCode === "LEAD_BROADCAST_CHANNEL_REQUIRED") return { label: "Not a channel", detail: "This link leads to a chat or group. Search works with channel publications." };
  if (source.lastErrorCode === "LEAD_INVITE_INVALID") return { label: "Invalid link", detail: "The invite expired or was revoked. A valid channel link is required." };
  if (source.lastErrorCode === "LEAD_CHANNEL_NOT_FOUND") return { label: "Channel not found", detail: "Telegram could not find the channel: its address may have changed." };
  if (source.monitoringState === "ACCESS_LOST") return { label: "No access", detail: "Telegram does not allow reading this channel. Check the account subscription." };
  if (source.lastErrorCode === "LEAD_RESOLVED_CHANNEL_NOT_APPROVED") return { label: "Waiting for connection", detail: "Access found; finish setting up the source." };
  if (source.addedVia === "AGENT" && !source.channelId) return agentState(source);
  if (!source.accountId || !source.channelId) return { label: "Not connected", detail: "A Telegram connection and access check are required." };
  if (source.monitoringState === "DISABLED") return { label: "Turned off", detail: "Search in this source is turned off." };
  if (source.accessType === "PUBLIC_CHANNEL") return { label: "Manual check", detail: "The account is not subscribed. The “Refresh” button checks the latest publications." };
  if (source.monitoringState === "ACTIVE") return { label: "Active", detail: "New publications arrive from Telegram automatically.", active: true };
  return { label: "On hold", detail: "Automatic fetching of new publications is paused." };
}

export function LeadSourceCard({ source, canManage, enabled }: { source: LeadSourceView; canManage: boolean; enabled: boolean }) {
  const tx = useUiText();
  const admitJob = useJobAdmission();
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
  const refresh = useModalAction();
  const startRefresh = () =>
    refresh.run(() =>
      admitJob(
        source.id,
        admitAnew((key) => leadDiscoveryApi.refreshSourcesJob(source.id, key)),
        source.workspaceId,
      ),
    );
  const url = leadSafeUrl(source.url);
  return <tr className="border-b border-neutral-800/80 last:border-0 hover:bg-neutral-900/60">
    <td className="px-4 py-3"><div className="flex min-w-0 items-center gap-3"><IconAvatar icon={avatar} label={channelName} size="sm" className="!rounded-full" decorative /><div className="min-w-0"><h3 className="max-w-72 truncate text-sm font-medium" title={channelName}>{url ? <a href={url} target="_blank" rel="noreferrer" className="hover:text-blue-300">{channelName}</a> : channelName}</h3>{source.username ? <span className="text-xs text-neutral-500">@{source.username}</span> : null}{source.coverageFrom ? <span className="block text-xs text-neutral-500">{ru ? "Покрытие с" : tx("Coverage from")} {new Date(source.coverageFrom).toLocaleDateString(ru ? "ru-RU" : "en-US")}</span> : null}</div></div></td>
    <td className="px-4 py-3 text-sm"><span className="inline-flex items-center gap-1.5 rounded-md bg-blue-950/60 px-2 py-1 text-blue-300"><TopicIcon size={14} aria-hidden="true" /><span>{topicParts[0]}</span>{topicParts.length > 1 ? <span tabIndex={0} title={topicParts.slice(1).join(" · ")} aria-label={topicParts.slice(1).join(" · ")}><Info size={14} /></span> : null}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Публикации" : tx("Posts")}><FileText size={16} className="text-neutral-500" />{source.metrics.observedPosts}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Рекламные публикации" : tx("Advertisements")}><Megaphone size={16} className="text-amber-400" />{source.metrics.advertisements}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Взаимопиар" : tx("Mutual promotion")}><Repeat2 size={16} className="text-violet-400" />{source.metrics.mutualPromotions ?? "—"}</span></td>
    <td className="px-4 py-3"><span className="inline-flex items-center gap-2 text-sm text-neutral-200" title={ru ? "Кандидаты" : tx("Candidates")}><Users size={16} className="text-blue-400" />{source.metrics.uniqueCandidates}</span></td>
    <td className="px-4 py-3"><span title={tx(state.detail)}><LeadSourceStatus active={Boolean(state.active)}>{tx(state.label)}</LeadSourceStatus></span></td>
    <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-400">{source.searchCheckedAt ? <span className="mb-1 block text-neutral-300">{tx("Agent checked: {checked}, next time: {next}", { checked: new Date(source.searchCheckedAt).toLocaleDateString(ru ? "ru-RU" : "en-US"), next: source.searchNextAt ? new Date(source.searchNextAt).toLocaleDateString(ru ? "ru-RU" : "en-US") : "—" })}</span> : null}{source.lastObservedAt ? new Date(source.lastObservedAt).toLocaleString(ru ? "ru-RU" : "en-US") : "—"}<span className="mt-1 block">{ru ? "Покрытие" : tx("Coverage")}: {source.coverageFrom ? new Date(source.coverageFrom).toLocaleDateString(ru ? "ru-RU" : "en-US") : "—"} – {source.coverageTo ? new Date(source.coverageTo).toLocaleDateString(ru ? "ru-RU" : "en-US") : "—"}</span></td>
    <td className="px-4 py-3"><div className="flex items-center justify-end gap-1">{canManage ? <>
        <Button disabled={!enabled || !connected || refresh.pending} onClick={() => void startRefresh()} className="!min-h-8 !px-2 !py-1 !text-xs">{refresh.pending ? (ru ? "Проверяем…" : tx("Checking…")) : (ru ? "Обновить" : tx("Refresh"))}</Button>
      </> : null}</div></td></tr>;
}
