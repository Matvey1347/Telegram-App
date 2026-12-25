"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Pencil } from "lucide-react";
import {
  clientLinkHref,
  type TelegramAdvertiserLink,
} from "@telegram-system/shared";
import { Button, DateInput, Input } from "@/components/ui/primitives";
import en from "@/i18n/locales/en/crm-clients";
import { telegramAdSalesApi } from "@/lib/api";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Key = Extract<keyof typeof en, `crmClients.links.${string}`>;
type Draft = { channelName: string; url: string; addedOn: string };

const emptyDraft: Draft = { channelName: "", url: "", addedOn: "" };

function useLinkText() {
  const i18n = useOptionalI18n();
  const t = (key: Key, values: Record<string, string> = {}) =>
    i18n
      ? i18n.t(key, values)
      : en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");
  // A calendar day (`YYYY-MM-DD`) is read as UTC midnight, so it is shown in UTC.
  const day = (value: string) => {
    const date = new Date(value);
    const calendar = value.length === 10;
    const sameYear = (calendar ? date.getUTCFullYear() : date.getFullYear()) === new Date().getFullYear();
    return new Intl.DateTimeFormat(i18n?.locale === "ru" ? "ru-RU" : "en-GB", {
      day: "numeric",
      month: "short",
      ...(calendar ? { timeZone: "UTC" } : {}),
      ...(sameYear ? {} : { year: "numeric" }),
    })
      .format(date)
      .replace(/\.(?=\s|$)/g, "");
  };
  return { t, day };
}

type Props = { advertiserId: string; canEdit: boolean };

/** The links a client gave us to advertise, with when each one last went out. */
export function CrmClientLinks(props: Props) {
  return useAppearance().appearance.design === "v2" ? <ClientLinks {...props} /> : null;
}

function ClientLinks({
  advertiserId,
  canEdit,
}: Props) {
  const { t, day } = useLinkText();
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [editing, setEditing] = useState<(Draft & { id: string }) | null>(null);
  const root = ["telegram-advertiser-links", advertiserId];
  const links = useQuery({
    queryKey: [...root, archived],
    queryFn: () => telegramAdSalesApi.listAdvertiserLinks(advertiserId, archived),
  });
  const loadStatus = (links.error as { response?: { status?: number } } | null)
    ?.response?.status;
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root }),
  });
  const status = (change.error as { response?: { status?: number } } | null)
    ?.response?.status;

  const add = (event: FormEvent) => {
    event.preventDefault();
    change.mutate(
      () =>
        telegramAdSalesApi.createAdvertiserLink(advertiserId, {
          channelName: draft.channelName.trim(),
          url: draft.url.trim(),
          ...(draft.addedOn ? { addedOn: draft.addedOn } : {}),
        }),
      { onSuccess: () => setDraft(emptyDraft) },
    );
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const { id, ...values } = editing;
    change.mutate(
      () => telegramAdSalesApi.updateAdvertiserLink(advertiserId, id, values),
      { onSuccess: () => setEditing(null) },
    );
  };

  const fields = (value: Draft, set: (next: Draft) => void) => (
    <>
      <Input
        value={value.channelName}
        maxLength={160}
        aria-label={t("crmClients.links.channel")}
        placeholder={t("crmClients.links.channel")}
        onChange={(event) => set({ ...value, channelName: event.target.value })}
      />
      <Input
        value={value.url}
        maxLength={512}
        aria-label={t("crmClients.links.url")}
        placeholder="t.me/…"
        onChange={(event) => set({ ...value, url: event.target.value })}
      />
      <DateInput
        value={value.addedOn}
        aria-label={t("crmClients.links.addedOn")}
        placeholder={t("crmClients.links.addedOn")}
        onChange={(event) => set({ ...value, addedOn: event.target.value })}
      />
    </>
  );
  const ready = (value: Draft) =>
    Boolean(value.channelName.trim() && value.url.trim()) && !change.isPending;
  const formClass =
    "grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_150px_auto]";

  const iconButton = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
  ) => (
    <Button
      type="button"
      variant="secondary"
      className="h-8 w-8 shrink-0 px-0"
      aria-label={label}
      title={label}
      disabled={change.isPending}
      onClick={onClick}
    >
      {icon}
    </Button>
  );

  const usage = (link: TelegramAdvertiserLink) => (
    <p className="flex flex-wrap gap-x-3 text-xs text-neutral-500">
      <span>
        {link.lastUsedAt
          ? t("crmClients.links.lastUsed", { date: day(link.lastUsedAt) })
          : t("crmClients.links.never")}
      </span>
      {link.plannedAt ? (
        <span className="text-amber-200">
          {t("crmClients.links.planned", { date: day(link.plannedAt) })}
        </span>
      ) : null}
      <span>{t("crmClients.links.given", { date: day(link.addedOn) })}</span>
    </p>
  );

  // An API without client links answers 404: nothing to show and nothing to press.
  if (!archived && !links.data && (links.isPending || loadStatus === 404)) return null;

  return (
    <section className="space-y-3 border-t border-neutral-800 pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white">
            {t("crmClients.links.title")}
          </h3>
          <p className="text-xs text-neutral-500">{t("crmClients.links.hint")}</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          className="h-8 px-2 text-xs"
          onClick={() => {
            setArchived(!archived);
            setEditing(null);
            change.reset();
          }}
        >
          {t(
            archived
              ? "crmClients.links.hideArchive"
              : "crmClients.links.showArchive",
          )}
        </Button>
      </div>
      {links.isLoading ? (
        <p className="text-xs text-neutral-500">{t("crmClients.links.loading")}</p>
      ) : null}
      {links.isError ? (
        <p role="alert" className="text-xs text-amber-200">
          {t("crmClients.links.loadFailed")}
        </p>
      ) : null}
      {links.data?.length === 0 ? (
        <p className="text-xs text-neutral-500">
          {t(
            archived
              ? "crmClients.links.emptyArchive"
              : "crmClients.links.empty",
          )}
        </p>
      ) : null}
      <ul className="space-y-2">
        {links.data?.map((link) => (
          <li
            key={link.id}
            className="rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2"
          >
            {editing?.id === link.id ? (
              <form className={formClass} onSubmit={save}>
                {fields(editing, (next) => setEditing({ ...next, id: link.id }))}
                <div className="flex gap-2">
                  <Button type="submit" disabled={!ready(editing)}>
                    {t("crmClients.links.save")}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setEditing(null)}
                  >
                    {t("crmClients.links.cancel")}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm text-neutral-200">
                    {link.channelName}
                  </p>
                  <a
                    className="break-all text-sm text-sky-300 hover:underline"
                    href={clientLinkHref(link.url)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {link.url}
                  </a>
                  {usage(link)}
                </div>
                {canEdit && !archived ? (
                  <>
                    {iconButton(
                      t("crmClients.links.edit", { name: link.channelName }),
                      <Pencil size={14} aria-hidden="true" />,
                      () => {
                        change.reset();
                        setEditing({
                          id: link.id,
                          channelName: link.channelName,
                          url: link.url,
                          addedOn: link.addedOn,
                        });
                      },
                    )}
                    {iconButton(
                      t("crmClients.links.archive", { name: link.channelName }),
                      <Archive size={14} aria-hidden="true" />,
                      () =>
                        change.mutate(() =>
                          telegramAdSalesApi.archiveAdvertiserLink(advertiserId, link.id),
                        ),
                    )}
                  </>
                ) : null}
                {canEdit && archived
                  ? iconButton(
                      t("crmClients.links.restore", { name: link.channelName }),
                      <ArchiveRestore size={14} aria-hidden="true" />,
                      () =>
                        change.mutate(() =>
                          telegramAdSalesApi.restoreAdvertiserLink(advertiserId, link.id),
                        ),
                    )
                  : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      {change.isError ? (
        <p role="alert" className="text-xs text-amber-200">
          {t(
            status === 409
              ? "crmClients.links.duplicate"
              : status === 400
                ? "crmClients.links.invalid"
                : "crmClients.links.failed",
          )}
        </p>
      ) : null}
      {canEdit && !archived ? (
        <form className={formClass} onSubmit={add}>
          {fields(draft, setDraft)}
          <Button type="submit" disabled={!ready(draft)}>
            {t("crmClients.links.add")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
