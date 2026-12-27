"use client";

import { useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserChannelPage } from "@telegram-system/shared";
import { Button, FormField, Input } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { ChannelChoice } from "./crm-client-channel-choice";
import { ClientChannelPrice } from "./crm-client-channel-price";
import { AddLinkForm, LinkError, LinkRow, LinkUsage } from "./crm-client-link-row";
import { nameNeeded, useClientChange, useLinkText } from "./crm-client-link-text";
import { DeleteButton, RowButton } from "./crm-client-row-button";

/** A channel is named by its link; only one Telegram does not show has to be named by hand. */
export function AddClientChannel({ advertiserId }: { advertiserId: string }) {
  const { t } = useLinkText();
  const change = useClientChange(advertiserId);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [unknown, setUnknown] = useState(false);
  const add = (event: FormEvent) => {
    event.preventDefault();
    change.mutate(
      () => telegramAdSalesApi.createAdvertiserChannel(advertiserId, {
        url: url.trim(),
        ...(unknown ? { title: title.trim() } : {}),
      }),
      {
        onSuccess: () => { setUrl(""); setTitle(""); setUnknown(false); },
        onError: (error) => { if (nameNeeded(error)) setUnknown(true); },
      },
    );
  };
  return (
    <form className="space-y-2" onSubmit={add}>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input value={url} maxLength={512} disabled={change.isPending} aria-label={t("crmClients.channels.url")} placeholder={t("crmClients.channels.url")}
          onChange={(event) => {
            setUrl(event.target.value);
            setUnknown(false);
            change.reset();
          }} />
        {unknown ? (
          <Input value={title} maxLength={160} disabled={change.isPending} aria-label={t("crmClients.channels.name")} placeholder={t("crmClients.channels.name")}
            className="sm:col-start-1" onChange={(event) => setTitle(event.target.value)} />
        ) : null}
        <Button type="submit" disabled={change.isPending || !url.trim() || (unknown && !title.trim())}>
          {t("crmClients.channels.add")}
        </Button>
      </div>
      {unknown ? <p role="status" className="text-xs text-amber-200">{t("crmClients.channels.typeName")}</p> : null}
      <LinkError errorKey={change.errorKey} />
    </form>
  );
}

/** Whether we can get the channel's links, and through whom; Telegram is not asked. */
function ChannelAccess({ channel: { access, telegramChannelId } }: { channel: TelegramAdvertiserChannel }) {
  const { t } = useLinkText();
  const own = telegramChannelId ? t("crmClients.channels.own") : null;
  // An API released earlier knows only whether the channel is ours.
  if (!access && own) return <p className="text-xs text-neutral-500">{own}</p>;
  const names = access?.through.map((item) => item.name ?? t("crmClients.channels.systemBot")).join(", ");
  const [status, hint, tone] = access?.state === "links"
    ? [t("crmClients.channels.accessLinks"), t("crmClients.channels.accessThrough", { names: names ?? "" }), "text-emerald-300"]
    : access?.state === "none"
      ? [t("crmClients.channels.accessNone"), t("crmClients.channels.accessNoneHint"), "text-amber-200"]
      : [t("crmClients.channels.accessUnknown"), t("crmClients.channels.accessUnknownHint"), "text-neutral-300"];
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
  const { t, count } = useLinkText();
  const { id, advertiserId } = channel;
  const change = useClientChange(advertiserId);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const name = channelName(channel.title);
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (!title?.trim() || title.trim() === channel.title) return setTitle(null);
    change.mutate(() => telegramAdSalesApi.renameAdvertiserChannel(advertiserId, id, title.trim()), { onSuccess: () => setTitle(null) });
  };

  const actions = canEdit ? (
    <>
      {archived ? (
        <RowButton label={t("crmClients.links.restore", { name })} icon={<ArchiveRestore size={14} aria-hidden="true" />} disabled={change.isPending}
          onClick={() => change.mutate(() => telegramAdSalesApi.restoreAdvertiserChannel(advertiserId, id))} />
      ) : (
        <>
          <RowButton label={t("crmClients.links.edit", { name })} icon={<Pencil size={14} aria-hidden="true" />} disabled={change.isPending}
            onClick={() => { change.reset(); setTitle(channel.title); }} />
          <RowButton label={t("crmClients.links.archive", { name })} icon={<Archive size={14} aria-hidden="true" />} disabled={change.isPending}
            onClick={() => change.mutate(() => telegramAdSalesApi.archiveAdvertiserChannel(advertiserId, id))} />
        </>
      )}
      <DeleteButton advertiserId={advertiserId} name={name} hint="crmClients.channels.deleteHint"
        onDelete={() => telegramAdSalesApi.deleteAdvertiserChannel(advertiserId, id)} />
    </>
  ) : null;

  return (
    <li className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2">
      {title === null ? (
        <div className="flex items-start gap-2">
          <StepAvatar channel name={name} url={channel.photoUrl ?? page?.photoUrl} />
          <div className="min-w-0 flex-1">
            <p className="break-words text-sm font-medium text-neutral-200">{name}</p>
            {page === undefined ? null : (
              <p className="text-xs text-neutral-400">
                {page?.subscribers == null ? t("crmClients.channels.noSubscribers") : t("crmClients.channels.subscribers", { count: count(page.subscribers) })}
              </p>
            )}
          </div>
          {actions}
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={rename}>
          <FormField label={t("crmClients.channels.name")}>
            <Input value={title} maxLength={160} aria-label={t("crmClients.channels.name")} onChange={(event) => setTitle(event.target.value)} />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={change.isPending || !title.trim()}>{t("crmClients.links.save")}</Button>
            <Button type="button" variant="secondary" onClick={() => setTitle(null)}>{t("crmClients.links.cancel")}</Button>
          </div>
        </form>
      )}
      <LinkError errorKey={change.errorKey} />
      <div>
        <ChannelAccess channel={channel} />
        <LinkUsage lastUsedAt={channel.lastUsedAt} plannedAt={channel.plannedAt} />
      </div>
      <ClientChannelPrice channel={channel} canEdit={canEdit && !archived} />
      {canEdit && !archived ? <ChannelChoice channel={channel} /> : null}
      <div className="space-y-2 border-t border-neutral-800 pt-2">
        <h4 className="text-xs font-semibold text-neutral-400">{t(channel.links.length ? "crmClients.channels.links" : "crmClients.channels.noLinks")}</h4>
        {channel.links.length ? (
          <ul className="space-y-2">
            {channel.links.map((link) => (
              // A link of an archived channel comes back, and goes, with the channel.
              <li key={link.id}><LinkRow link={link} canEdit={canEdit && !archived} archived={archived} inChannel /></li>
            ))}
          </ul>
        ) : null}
        {canEdit && !archived ? (
          adding ? (
            <AddLinkForm advertiserId={advertiserId} channelId={id} onDone={() => setAdding(false)} />
          ) : (
            // Wrapped: a window pins a bordered block with a button of its own to its bottom edge.
            <div>
              <Button type="button" variant="secondary" className="h-8 px-2 text-xs" onClick={() => setAdding(true)}>
                <Plus size={14} aria-hidden="true" /> {t("crmClients.links.add")}
              </Button>
            </div>
          )
        ) : null}
      </div>
    </li>
  );
}
