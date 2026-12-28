"use client";

import { useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import { clientLinkHref, type TelegramAdvertiserLink } from "@telegram-system/shared";
import { Button, DateInput, Input } from "@/components/ui/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { useClientChange, useLinkText, type LinkTextKey } from "./crm-client-link-text";
import { EmojiNameInput } from "./crm-client-name-input";
import { DeleteButton, RowButton } from "./crm-client-row-button";

type LinkDraft = { title: string; url: string; addedOn: string };

/** One field a line: a name and an address are read whole while they are edited. */
const linkFormClass = "grid gap-3";

export function LinkError({ errorKey }: { errorKey: LinkTextKey | null }) {
  const { t } = useLinkText();
  return errorKey ? <p role="alert" className="text-xs text-amber-200">{t(errorKey)}</p> : null;
}

/** `title` is the link's own name inside a channel, and the channel's name without one: that one is shown without emoji. */
function LinkFields({ value, inChannel, onChange }: { value: LinkDraft; inChannel: boolean; onChange: (next: LinkDraft) => void }) {
  const { t } = useLinkText();
  const label = t(inChannel ? "crmClients.links.name" : "crmClients.links.channel");
  const setTitle = (title: string) => onChange({ ...value, title });
  return (
    <>
      <StepField plain label={label}>
        {inChannel ? <EmojiNameInput value={value.title} label={label} onChange={setTitle} />
          : <Input value={value.title} maxLength={160} aria-label={label} onChange={(event) => setTitle(event.target.value)} />}
      </StepField>
      <StepField label={t("crmClients.links.url")}>
        <Input value={value.url} maxLength={512} aria-label={t("crmClients.links.url")} placeholder="https://t.me/…" inputMode="url"
          onChange={(event) => onChange({ ...value, url: event.target.value })} />
      </StepField>
      <StepField plain label={t("crmClients.links.addedOn")}>
        <DateInput value={value.addedOn} aria-label={t("crmClients.links.addedOn")} triggerLabel={t("crmClients.links.pickDate")}
          onChange={(event) => onChange({ ...value, addedOn: event.target.value })} />
      </StepField>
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
        <LinkFields value={draft.now} inChannel={inChannel} onChange={(now) => setDraft({ ...draft, now })} />
        <div className="flex flex-wrap gap-2">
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
      {canEdit ? (
        <DeleteButton advertiserId={link.advertiserId} name={name} hint="crmClients.links.deleteHint"
          onDelete={() => telegramAdSalesApi.deleteAdvertiserLink(link.advertiserId, link.id)} />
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
      <LinkFields value={draft} inChannel={Boolean(channelId)} onChange={setDraft} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={change.isPending || !draft.url.trim() || (!channelId && !title)}>
          {t(channelId ? "crmClients.links.save" : "crmClients.links.add")}
        </Button>
        {onDone ? <Button type="button" variant="secondary" onClick={onDone}>{t("crmClients.links.cancel")}</Button> : null}
      </div>
      <LinkError errorKey={change.errorKey} />
    </form>
  );
}
