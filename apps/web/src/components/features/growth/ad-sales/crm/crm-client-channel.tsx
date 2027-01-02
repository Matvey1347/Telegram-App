"use client";

import { useState } from "react";
import { MetricPreviewLabel } from "@/lib/metric-preview-icons";
import { ChevronDown, Plus } from "lucide-react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserChannelPage } from "@telegram-system/shared";
import { Button, IconButton } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { PromoTypeMark } from "../../ad-campaigns/promo-type-select";
import { ClientChannelPrice } from "./crm-client-channel-price";
import { AddLinkForm, LinkError, LinkRow, LinkUsage } from "./crm-client-link-row";
import { useClientChange, useLinkText } from "./crm-client-link-text";
import { DeleteButton } from "./crm-client-row-button";

/** Whether we can get the channel's links, and through whom; a channel that is not ours and gives none says nothing. */
function ChannelAccess({ channel: { access, telegramChannelId } }: { channel: TelegramAdvertiserChannel }) {
  const { t } = useLinkText();
  const own = telegramChannelId ? t("crmClients.channels.own") : null;
  if (access?.state !== "links" && !(access?.state === "none" && own))
    return own ? <p className="text-xs text-neutral-500">{own}</p> : null;
  const names = access.through.map((item) => item.name ?? t("crmClients.channels.systemBot")).join(", ");
  const [status, hint, tone] = access.state === "links"
    ? [t("crmClients.channels.accessLinks"), t("crmClients.channels.accessThrough", { names }), "text-emerald-300"]
    : [t("crmClients.channels.accessNone"), t("crmClients.channels.accessNoneHint"), "text-amber-200"];
  return (
    <p className="break-words text-xs text-neutral-500">
      <span className={tone}>{status}</span> · {hint}{own ? ` · ${own}` : null}
    </p>
  );
}

/** `page` is what Telegram shows right now: null when it showed nothing, undefined while nobody has asked. */
export function ClientChannelCard({ channel, page, canEdit, archived }: {
  channel: TelegramAdvertiserChannel; page?: TelegramAdvertiserChannelPage | null; canEdit: boolean; archived: boolean;
}) {
  const { t, count, compactCount } = useLinkText();
  const { id, advertiserId } = channel;
  const change = useClientChange(advertiserId, true);
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const name = channelName(channel.title);
  const editable = canEdit && !archived;

  const actions = canEdit ? (
    <>
      {archived ? (
        <IconButton kind="restore" size="sm" aria-label={t("crmClients.links.restore", { name })} title={t("crmClients.links.restore", { name })} disabled={change.isPending}
          onClick={() => change.mutate(() => telegramAdSalesApi.restoreAdvertiserChannel(advertiserId, id))} />
      ) : (
        <>
          <IconButton kind="edit" size="sm" aria-label={t("crmClients.links.edit", { name })} title={t("crmClients.links.edit", { name })} disabled={change.isPending}
            onClick={() => { change.reset(); setEditing(true); }} />
          <IconButton kind="archive" size="sm" aria-label={t("crmClients.links.archive", { name })} title={t("crmClients.links.archive", { name })} disabled={change.isPending}
            onClick={() => change.mutate(() => telegramAdSalesApi.archiveAdvertiserChannel(advertiserId, id))} />
        </>
      )}
      <DeleteButton advertiserId={advertiserId} name={name} hint="crmClients.channels.deleteHint"
        onDelete={() => telegramAdSalesApi.deleteAdvertiserChannel(advertiserId, id)} />
    </>
  ) : null;

  return (
    <li className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2">
      {!editing || !editable ? (
        <div className="flex items-start gap-2">
          <StepAvatar channel name={name} url={channel.photoUrl ?? page?.photoUrl} />
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-medium text-neutral-200">{name}</p>
            {page === undefined ? null : (
              <p className="text-xs text-neutral-400">
                {page?.subscribers == null ? t("crmClients.channels.noSubscribers") : <span aria-label={t("crmClients.channels.subscribers", { count: count(page.subscribers) })}>
                  <MetricPreviewLabel metricKey="subscribers" label={compactCount(page.subscribers)} className="inline-flex items-center gap-1" />
                </span>}
              </p>
            )}
            {channel.promoType && <PromoTypeMark name={channel.promoType} />}
          </div>
          {actions}
        </div>
      ) : (
        <ClientChannelPrice channel={channel} close={() => setEditing(false)} />
      )}
      <LinkError errorKey={change.errorKey} />
      <div>
        <ChannelAccess channel={channel} />
        <LinkUsage lastUsedAt={channel.lastUsedAt} plannedAt={channel.plannedAt} />
      </div>
      {(!editing || !editable) && <ClientChannelPrice channel={channel} />}
      <div>
        <button type="button" className="flex min-h-11 border-t border-neutral-800 w-full items-center justify-between gap-2 text-sm font-medium text-blue-300"
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t("crmClients.channels.links", { count: count(channel.links.length) })}
          <ChevronDown size={16} aria-hidden className={expanded ? "rotate-180" : ""} />
        </button>
        {expanded && <div className="space-y-2 pb-1">
          {channel.links.length ? <ul className="space-y-2">
            {channel.links.map(link => <li key={link.id}>
              <LinkRow link={link} canEdit={editable} archived={archived} inChannel />
            </li>)}
          </ul> : <p className="text-xs text-neutral-500">{t("crmClients.channels.noLinks")}</p>}
          {editable && (adding ? <AddLinkForm advertiserId={advertiserId} channelId={id} onDone={() => setAdding(false)} /> :
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden /> {t("crmClients.links.add")}
            </Button>)}
        </div>}
      </div>
    </li>
  );
}
