"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import { clientLinkHref, type TelegramAdvertiserLink } from "@telegram-system/shared";
import { Button, DateInput, Input } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { useClientChange, useLinkText, type LinkTextKey } from "./crm-client-link-text";

export type LinkDraft = { title: string; url: string; addedOn: string };

export const linkFormClass = "grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_150px_auto]";

export function RowButton({ label, icon, disabled, onClick }: {
  label: string; icon: ReactNode; disabled?: boolean; onClick: () => void;
}) {
  return (
    <Button type="button" variant="secondary" className="h-8 w-8 shrink-0 px-0" aria-label={label} title={label}
      disabled={disabled} onClick={onClick}>
      {icon}
    </Button>
  );
}

export function LinkError({ errorKey }: { errorKey: LinkTextKey | null }) {
  const { t } = useLinkText();
  return errorKey ? <p role="alert" className="text-xs text-amber-200">{t(errorKey)}</p> : null;
}

/** `title` is the link's own name inside a channel, and the channel's name without one. */
export function LinkFields({ value, titleKey, onChange }: {
  value: LinkDraft; titleKey: LinkTextKey; onChange: (next: LinkDraft) => void;
}) {
  const { t } = useLinkText();
  return (
    <>
      <Input value={value.title} maxLength={160} aria-label={t(titleKey)} placeholder={t(titleKey)}
        onChange={(event) => onChange({ ...value, title: event.target.value })} />
      <Input value={value.url} maxLength={512} aria-label={t("crmClients.links.url")} placeholder="https://t.me/…"
        onChange={(event) => onChange({ ...value, url: event.target.value })} />
      <DateInput value={value.addedOn} aria-label={t("crmClients.links.addedOn")} triggerLabel={t("crmClients.links.pickDate")} placeholder={t("crmClients.links.addedOn")}
        onChange={(event) => onChange({ ...value, addedOn: event.target.value })} />
    </>
  );
}

export function LinkUsage({ lastUsedAt, plannedAt, addedOn }: Pick<TelegramAdvertiserLink, "lastUsedAt" | "plannedAt"> & { addedOn?: string }) {
  const { t, day } = useLinkText();
  return (
    <p className="flex flex-wrap gap-x-3 text-xs text-neutral-500">
      <span>{lastUsedAt ? t("crmClients.links.lastUsed", { date: day(lastUsedAt) }) : t("crmClients.links.never")}</span>
      {plannedAt ? <span className="text-amber-200">{t("crmClients.links.planned", { date: day(plannedAt) })}</span> : null}
      {addedOn ? <span>{t("crmClients.links.given", { date: day(addedOn) })}</span> : null}
    </p>
  );
}

export function LinkRow({ link, canEdit, archived, inChannel = false }: {
  link: TelegramAdvertiserLink; canEdit: boolean; archived: boolean; inChannel?: boolean;
}) {
  const { t } = useLinkText();
  const change = useClientChange(link.advertiserId);
  const [draft, setDraft] = useState<{ was: LinkDraft; now: LinkDraft } | null>(null);
  const title = inChannel ? link.name : channelName(link.channelName);
  const name = title || link.url;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const { was, now } = draft;
    // Only what was changed here: the channel may have been renamed since the form was opened.
    const values = {
      ...(now.title.trim() !== was.title.trim()
        ? inChannel ? { name: now.title.trim() || null } : { channelName: now.title.trim() }
        : {}),
      ...(now.url.trim() !== was.url ? { url: now.url.trim() } : {}),
      ...(now.addedOn && now.addedOn !== was.addedOn ? { addedOn: now.addedOn } : {}),
    };
    if (!Object.keys(values).length) return setDraft(null);
    change.mutate(() => telegramAdSalesApi.updateAdvertiserLink(link.advertiserId, link.id, values), {
      onSuccess: () => setDraft(null),
    });
  };

  if (draft)
    return (
      <form className={linkFormClass} onSubmit={save}>
        <LinkFields value={draft.now} titleKey={inChannel ? "crmClients.links.name" : "crmClients.links.channel"}
          onChange={(now) => setDraft({ ...draft, now })} />
        <div className="flex gap-2">
          <Button type="submit" disabled={change.isPending || !draft.now.url.trim() || (!inChannel && !draft.now.title.trim())}>
            {t("crmClients.links.save")}
          </Button>
          <Button type="button" variant="secondary" onClick={() => { setDraft(null); change.reset(); }}>
            {t("crmClients.links.cancel")}
          </Button>
        </div>
        <LinkError errorKey={change.errorKey} />
      </form>
    );
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        {title ? <p className="break-words text-sm text-neutral-200">{title}</p> : null}
        <a className="break-all text-sm text-sky-300 hover:underline" href={clientLinkHref(link.url)} target="_blank" rel="noreferrer">
          {link.url}
        </a>
        <LinkUsage {...link} />
        <LinkError errorKey={change.errorKey} />
      </div>
      {canEdit && !archived ? (
        <>
          <RowButton label={t("crmClients.links.edit", { name })} icon={<Pencil size={14} aria-hidden="true" />} disabled={change.isPending}
            onClick={() => {
              const now = { title: (inChannel ? link.name : link.channelName) ?? "", url: link.url, addedOn: link.addedOn };
              change.reset();
              setDraft({ was: now, now });
            }} />
          <RowButton label={t("crmClients.links.archive", { name })} icon={<Archive size={14} aria-hidden="true" />} disabled={change.isPending}
            onClick={() => change.mutate(() => telegramAdSalesApi.archiveAdvertiserLink(link.advertiserId, link.id))} />
        </>
      ) : null}
      {canEdit && archived ? (
        <RowButton label={t("crmClients.links.restore", { name })} icon={<ArchiveRestore size={14} aria-hidden="true" />} disabled={change.isPending}
          onClick={() => change.mutate(() => telegramAdSalesApi.restoreAdvertiserLink(link.advertiserId, link.id))} />
      ) : null}
    </div>
  );
}

const emptyDraft: LinkDraft = { title: "", url: "", addedOn: "" };

/** A new link: into the given channel, or with the channel's name typed by hand. */
export function AddLinkForm({ advertiserId, channelId, onDone }: { advertiserId: string; channelId?: string; onDone?: () => void }) {
  const { t } = useLinkText();
  const change = useClientChange(advertiserId);
  const [draft, setDraft] = useState(emptyDraft);
  const title = draft.title.trim();
  const add = (event: FormEvent) => {
    event.preventDefault();
    change.mutate(
      () => telegramAdSalesApi.createAdvertiserLink(advertiserId, {
        ...(channelId ? { channelId, ...(title ? { name: title } : {}) } : { channelName: title }),
        url: draft.url.trim(),
        ...(draft.addedOn ? { addedOn: draft.addedOn } : {}),
      }),
      { onSuccess: () => { setDraft(emptyDraft); onDone?.(); } },
    );
  };
  return (
    <form className={linkFormClass} onSubmit={add}>
      <LinkFields value={draft} titleKey={channelId ? "crmClients.links.name" : "crmClients.links.channel"} onChange={setDraft} />
      <Button type="submit" disabled={change.isPending || !draft.url.trim() || (!channelId && !title)}>
        {t(channelId ? "crmClients.links.save" : "crmClients.links.add")}
      </Button>
      <LinkError errorKey={change.errorKey} />
    </form>
  );
}
