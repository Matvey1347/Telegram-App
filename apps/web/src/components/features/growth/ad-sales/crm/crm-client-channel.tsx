"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DraftModalScaffold } from "@/components/ui/draft-modal-scaffold";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { MetricPreviewLabel } from "@/lib/metric-preview-icons";
import { ChevronDown, Plus } from "lucide-react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserChannelPage } from "@telegram-system/shared";
import { Button, IconButton, Input } from "@/components/ui/primitives";
import { StepAvatar, StepField } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { ClientChannelPrice } from "./crm-client-channel-price";
import { AddLinkForm, LinkError, LinkRow, LinkUsage } from "./crm-client-link-row";
import { clientChannelsKey, clientLinksKey, linkErrorKey, nameNeeded, useClientChange, useLinkText } from "./crm-client-link-text";
import { DeleteButton } from "./crm-client-row-button";
import { RegionalLinksForm } from "./regional-links-form";

const emptyChannel = () => ({ url: "", title: "", unknown: false });

export function AddClientChannel({ advertiserId }: { advertiserId: string }) {
  const { t } = useLinkText();
  const formId = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyChannel);
  const { url, title, unknown } = form;
  const drafts = useWorkspaceModalDrafts({
    namespace: `crm-client-channel:${advertiserId}`, workspaceId: selectedWorkspaceDraftScope(),
    open, enabled: true, value: form, createInitialValue: emptyChannel, schemaVersion: 1,
    isMeaningful: value => Boolean(value.url.trim()), onRestore: setForm,
  });
  const create = useMutation({
    mutationFn: () => telegramAdSalesApi.createAdvertiserChannel(advertiserId, {
      url: url.trim(), ...(title.trim() ? { title: title.trim() } : {}),
    }),
    onSuccess: async channel => {
      const key = clientChannelsKey(advertiserId);
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<TelegramAdvertiserChannel[]>([...key, false], rows =>
        [channel, ...(rows ?? []).filter(row => row.id !== channel.id)]);
      void client.invalidateQueries({ queryKey: [...key, true] });
      void client.invalidateQueries({ queryKey: [...key, "pages"] });
      void client.invalidateQueries({ queryKey: clientLinksKey(advertiserId) });
      drafts.clearCurrentDraft();
      setOpen(false);
    },
    onError: error => { if (nameNeeded(error)) setForm({ ...form, unknown: true }); },
  });
  const label = t("crmClients.channels.add");
  return <div>
    <Button type="button" onClick={() => { create.reset(); setForm(emptyChannel()); setOpen(true); }}>
      <Plus size={16} aria-hidden />{label}
    </Button>
    <DraftModalScaffold open={open} centered size="xs" title={label} loading={create.isPending} onClose={() => setOpen(false)}
      drafts={drafts.pendingDrafts} draftTitleFor={value => value.title || label}
      onContinueDraft={drafts.continueDraft} onDeleteDraft={drafts.deleteDraft} onCreateDraft={drafts.createNewDraft}
      footer={!drafts.pendingDrafts.length && <Button type="submit" form={formId} loading={create.isPending}
        disabled={!url.trim() || (unknown && !title.trim())}>{t("crmClients.links.save")}</Button>}>
      <form id={formId} className="space-y-2" onSubmit={event => {
        event.preventDefault();
        if (!create.isPending && url.trim() && (!unknown || title.trim())) create.mutate();
      }}>
        <StepField label={t("crmClients.channels.url")}>
          <Input value={url} inputMode="url" maxLength={512} disabled={create.isPending} aria-label={t("crmClients.channels.url")}
            onChange={event => { setForm({ ...emptyChannel(), url: event.target.value }); create.reset(); }} />
        </StepField>
        {unknown && <StepField label={t("crmClients.channels.name")}>
          <Input value={title} maxLength={160} disabled={create.isPending} aria-label={t("crmClients.channels.name")}
            onChange={event => setForm({ ...form, title: event.target.value })} />
        </StepField>}
        {unknown && <p role="status" className="text-xs text-amber-200">{t("crmClients.channels.typeName")}</p>}
        <LinkError errorKey={linkErrorKey(create.error)} />
      </form>
    </DraftModalScaffold>
  </div>;
}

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
export function ClientChannelCard({ channel, page, canEdit, archived, existingUrls, otherRegionalBusy, onRegionalBusyChange }: {
  channel: TelegramAdvertiserChannel; page?: TelegramAdvertiserChannelPage | null; canEdit: boolean; archived: boolean; existingUrls: string[];
  otherRegionalBusy: boolean; onRegionalBusyChange: (busy: boolean) => void;
}) {
  const { t, count, compactCount } = useLinkText();
  const { id, advertiserId } = channel;
  const change = useClientChange(advertiserId);
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingMultiple, setAddingMultiple] = useState(false);
  const [addingMultipleBusy, setAddingMultipleBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const name = channelName(channel.title);
  const editable = canEdit && !archived;
  const busyElsewhere = otherRegionalBusy && !addingMultipleBusy;

  const actions = canEdit && !otherRegionalBusy ? (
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
          aria-expanded={expanded} disabled={addingMultipleBusy || busyElsewhere} onClick={() => setExpanded(!expanded)}>
          {t("crmClients.channels.links", { count: count(channel.links.length) })}
          <ChevronDown size={16} aria-hidden className={expanded ? "rotate-180" : ""} />
        </button>
        {expanded && <div className="space-y-2 pb-1">
          {channel.links.length ? <ul className="space-y-2">
            {channel.links.map(link => <li key={link.id}>
              <LinkRow link={link} canEdit={editable && !otherRegionalBusy} archived={archived} inChannel />
            </li>)}
          </ul> : <p className="text-xs text-neutral-500">{t("crmClients.channels.noLinks")}</p>}
          {editable && !otherRegionalBusy && (adding ? <AddLinkForm advertiserId={advertiserId} channelId={id} onDone={() => setAdding(false)} /> :
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden /> {t("crmClients.links.add")}
            </Button>)}
          {editable && <Button type="button" variant="secondary" disabled={addingMultipleBusy || busyElsewhere} onClick={() => setAddingMultiple(!addingMultiple)}>
            <Plus size={14} aria-hidden /> {t("crmClients.links.addMultiple")}
          </Button>}
          {editable && addingMultiple && <RegionalLinksForm advertiserId={advertiserId} channelId={id} existingUrls={existingUrls} onBusyChange={busy => { setAddingMultipleBusy(busy); onRegionalBusyChange(busy); }} />}
        </div>}
      </div>
    </li>
  );
}
