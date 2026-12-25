"use client";

import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Pencil, Plus, RefreshCw } from "lucide-react";
import type { TelegramAdvertiserChannel, TelegramAdvertiserChannelProblem } from "@telegram-system/shared";
import { ImportChannelModal } from "@/components/features/telegram/telegram/telegram-channels-import-modal";
import { telegramChannelsPermissions } from "@/components/features/telegram/telegram/telegram-channels-permissions";
import { Button, Input } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { telegramAdSalesApi, telegramChannelsApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { invalidateTelegramChannelQueries } from "@/lib/features/telegram/telegram-query-invalidation";
import { useAuth } from "@/providers/auth-provider";
import { AddLinkForm, LinkError, LinkRow, LinkUsage, RowButton } from "./crm-client-link-row";
import { failureOf, nameNeeded, useClientChange, useLinkText } from "./crm-client-link-text";

const problemKeys = {
  EXPIRED: "crmClients.channels.problemExpired",
  NOT_FOUND: "crmClients.channels.problemNotFound",
  LIMITED: "crmClients.channels.problemLimited",
  UNAVAILABLE: "crmClients.channels.problemUnavailable",
  NO_ACCOUNT: "crmClients.channels.problemNoAccount",
  ACCOUNTS_PUBLISH: "crmClients.channels.problemPublish",
  NOT_TELEGRAM: "crmClients.channels.problemNotTelegram",
} as const;
const problemKey = (problem?: string) =>
  problemKeys[problem as TelegramAdvertiserChannelProblem] ?? problemKeys.UNAVAILABLE;

/** A channel is added by one link; a name is asked for only when Telegram did not show it. */
export function AddClientChannel({ advertiserId }: { advertiserId: string }) {
  const { t } = useLinkText();
  const change = useClientChange(advertiserId);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const add = (event: FormEvent) => {
    event.preventDefault();
    change.mutate(
      () => telegramAdSalesApi.createAdvertiserChannel(advertiserId, {
        url: url.trim(),
        ...(problem ? { title: title.trim() } : {}),
      }),
      {
        onSuccess: () => { setUrl(""); setTitle(""); setProblem(null); },
        onError: (error) => { if (nameNeeded(error)) setProblem(failureOf(error)?.data?.problem ?? "UNAVAILABLE"); },
      },
    );
  };
  return (
    <form className="space-y-2" onSubmit={add}>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Input value={url} maxLength={512} aria-label={t("crmClients.channels.url")} placeholder={t("crmClients.channels.url")}
          onChange={(event) => { setUrl(event.target.value); setProblem(null); change.reset(); }} />
        {problem ? (
          <Input value={title} maxLength={160} aria-label={t("crmClients.channels.name")} placeholder={t("crmClients.channels.name")}
            className="sm:col-start-1" onChange={(event) => setTitle(event.target.value)} />
        ) : null}
        <Button type="submit" disabled={change.isPending || !url.trim() || (problem !== null && !title.trim())}>
          {t("crmClients.channels.add")}
        </Button>
      </div>
      {change.isPending ? <p role="status" className="text-xs text-neutral-500">{t("crmClients.channels.looking")}</p> : null}
      {problem && !change.isPending ? (
        <p role="alert" className="text-xs text-amber-200">{t(problemKey(problem))} {t("crmClients.channels.typeName")}</p>
      ) : null}
      <LinkError errorKey={change.errorKey} />
    </form>
  );
}

export function ClientChannelCard({ channel, canEdit, archived }: { channel: TelegramAdvertiserChannel; canEdit: boolean; archived: boolean }) {
  const { t, day } = useLinkText();
  const { id, advertiserId } = channel;
  const change = useClientChange(advertiserId);
  const check = useClientChange(advertiserId);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const name = channelName(channel.title);
  const busy = change.isPending || check.isPending;
  const missing = channel.access === "ADMIN" && !channel.telegramChannelId;
  const access = missing
    ? "crmClients.channels.accessMissing"
    : channel.access === "ADMIN"
      ? "crmClients.channels.accessAdmin"
      : channel.access === "NONE"
        ? "crmClients.channels.accessNone"
        : "crmClients.channels.accessUnknown";
  const checkAgain = () => {
    setProblem(null);
    check.mutate(async () => setProblem((await telegramAdSalesApi.checkAdvertiserChannel(advertiserId, id)).problem));
  };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (!title?.trim() || title.trim() === channel.title) return setTitle(null);
    change.mutate(() => telegramAdSalesApi.renameAdvertiserChannel(advertiserId, id, title.trim()), { onSuccess: () => setTitle(null) });
  };

  return (
    <li className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2">
      <div className="flex items-start gap-2">
        <StepAvatar channel name={name} url={channel.photoUrl} />
        <div className="min-w-0 flex-1">
          {title === null ? (
            <p className="break-words text-sm font-medium text-neutral-200">{name}</p>
          ) : (
            <form className="flex flex-wrap gap-2" onSubmit={rename}>
              <Input value={title} maxLength={160} aria-label={t("crmClients.channels.name")} onChange={(event) => setTitle(event.target.value)} />
              <Button type="submit" disabled={busy || !title.trim()}>{t("crmClients.links.save")}</Button>
              <Button type="button" variant="secondary" onClick={() => setTitle(null)}>{t("crmClients.links.cancel")}</Button>
            </form>
          )}
          <p className="text-xs text-neutral-500">
            {t(access)}
            {channel.access && channel.accessCheckedAt ? <> · {t("crmClients.channels.checkedOn", { date: day(channel.accessCheckedAt) })}</> : null}
          </p>
          <LinkUsage lastUsedAt={channel.lastUsedAt} plannedAt={channel.plannedAt} />
        </div>
        {canEdit && !archived && title === null ? (
          <>
            <RowButton label={t("crmClients.channels.check", { name })} icon={<RefreshCw size={14} aria-hidden="true" />} disabled={busy} onClick={checkAgain} />
            <RowButton label={t("crmClients.links.edit", { name })} icon={<Pencil size={14} aria-hidden="true" />} disabled={busy}
              onClick={() => { change.reset(); setTitle(channel.title); }} />
            <RowButton label={t("crmClients.links.archive", { name })} icon={<Archive size={14} aria-hidden="true" />} disabled={busy}
              onClick={() => change.mutate(() => telegramAdSalesApi.archiveAdvertiserChannel(advertiserId, id))} />
          </>
        ) : null}
        {canEdit && archived ? (
          <RowButton label={t("crmClients.links.restore", { name })} icon={<ArchiveRestore size={14} aria-hidden="true" />} disabled={busy}
            onClick={() => change.mutate(() => telegramAdSalesApi.restoreAdvertiserChannel(advertiserId, id))} />
        ) : null}
      </div>
      {check.isPending ? <p role="status" className="text-xs text-neutral-500">{t("crmClients.channels.looking")}</p> : null}
      {problem ? <p role="alert" className="text-xs text-amber-200">{t(problemKey(problem))}</p> : null}
      <LinkError errorKey={change.errorKey ?? (check.isError ? "crmClients.channels.checkFailed" : null)} />
      {canEdit && !archived && missing ? <AddToNexeloq link={channel.links[0]?.url ?? ""} onAdded={checkAgain} /> : null}
      {channel.links.length ? (
        <ul className="space-y-2 border-t border-neutral-800 pt-2">
          {channel.links.map((link) => (
            // A link of an archived channel comes back with the channel.
            <li key={link.id}><LinkRow link={link} canEdit={canEdit && !archived} archived={archived} inChannel /></li>
          ))}
        </ul>
      ) : null}
      {canEdit && !archived ? (
        adding ? (
          <AddLinkForm advertiserId={advertiserId} channelId={id} onDone={() => setAdding(false)} />
        ) : (
          <Button type="button" variant="secondary" className="h-8 px-2 text-xs" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /> {t("crmClients.links.add")}
          </Button>
        )
      ) : null}
    </li>
  );
}

/** Our account is an admin there, but the channel is not in the workspace: only a person adds it. */
function AddToNexeloq({ link, onAdded }: { link: string; onAdded: () => void }) {
  const { t } = useLinkText();
  const { workspace } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!telegramChannelsPermissions(workspace?.access).canCreate) return null;
  const submit = async (input: string) => {
    setBusy(true);
    setFailed(false);
    try {
      await telegramChannelsApi.import({ input });
      void invalidateTelegramChannelQueries(queryClient);
      onAdded();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };
  return (
    <>
      <Button type="button" className="h-8 px-2 text-xs" onClick={() => setOpen(true)}>{t("crmClients.channels.addToNexeloq")}</Button>
      {failed ? <p role="alert" className="text-xs text-amber-200">{t("crmClients.channels.addFailed")}</p> : null}
      {open ? <ImportChannelModal open initialInput={link} onClose={() => setOpen(false)} onSubmit={(input) => void submit(input)} isSubmitting={busy} /> : null}
    </>
  );
}
