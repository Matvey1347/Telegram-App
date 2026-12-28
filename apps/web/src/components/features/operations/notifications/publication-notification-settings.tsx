"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Bot, Eye, UsersRound } from "lucide-react";
import {
  publicationConfirmationDestinations,
  publicationNotificationDestinations,
  type PublicationConfirmationDestination,
  type PublicationNotificationDestination,
  type PublicationNotificationPreview,
  type PublicationNotificationLine,
  type PublicationNotificationPart,
  type PublicationNotificationSettings as Settings,
} from "@telegram-system/shared";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { Select, Button as V2Button, Card as V2Card } from "@/components/ui/v2/primitives";
import { useDeliveryCopy } from "./v2/delivery-copy";
import { OptionIcon } from "@/components/ui/select-shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import {
  ErrorState,
  Button as ClassicButton,
  MultiSelect,
  CustomSelect,
  Card as ClassicCard,
  LoadingState,
  Modal,
  ToggleRow,
} from "@/components/ui/primitives";
import { publicationNotificationsApi } from "@/lib/features/operations/publication-notifications-api";
import { publicationNotificationKeys } from "@/lib/query-keys";
import { useUiText } from "@/i18n/ui-text";

type Destination = PublicationNotificationDestination | PublicationConfirmationDestination;

function MessagePart({ text, href, strong, icon }: PublicationNotificationPart) {
  if (icon) {
    return (
      <span className="inline-flex items-center gap-1.5 align-middle">
        <IconAvatar icon={icon} size="xs" decorative />
        {text && <span className={strong ? "font-semibold" : undefined}>{text}</span>}
      </span>
    );
  }
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-sky-300 underline">
      {text}
    </a>
  ) : (
    <span className={strong ? "font-semibold" : undefined}>{text}</span>
  );
}

function MessagePreview({
  title,
  lines,
  destination,
}: {
  title: string;
  lines: PublicationNotificationLine[];
  destination?: Destination;
}) {
  const copy = useDeliveryCopy();
  const v2 = useIsV2();
  const Icon = destination && destinationIcons[destination];
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium text-neutral-300">{title}</h3>
      {destination && (
        <p className="mb-2 flex items-center gap-1.5 text-xs text-neutral-400">
          {Icon && <Icon size={16} aria-hidden />}
          {copy[destination]}
        </p>
      )}
      <div
        className={`space-y-1 rounded-xl p-3 text-sm leading-6 text-white ${destination === "IN_APP" || v2 ? "border border-neutral-700 bg-neutral-900" : "bg-[#1e2c3b]"}`}
      >
        {lines.map(({ icon, parts, indent, quote, ...part }, index) => (
          <div
            key={index}
            className={`flex min-h-5 items-start gap-1.5 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${indent ? "pl-5" : ""} ${quote ? "ml-1 border-l-2 border-sky-400/60 pl-2" : ""}`}
          >
            {icon && <IconAvatar icon={icon} size="xs" decorative />}
            <div className="min-w-0">
              {(parts ?? [part]).map((item, partIndex) => (
                <MessagePart key={partIndex} {...item} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const destinationIcons = {
  IN_APP: Bell,
  TELEGRAM_GROUP: UsersRound,
  TELEGRAM_PRIVATE: Bot,
  DISABLED: BellOff,
};
const messageGroups = [
  { title: "confirmations", messages: ["scheduledConfirmation", "publishedConfirmation"], options: publicationConfirmationDestinations },
  { title: "daily", messages: ["publicationCheck"], options: publicationConfirmationDestinations },
  { title: "ai", messages: ["autopilot", "autopilotError"], options: publicationNotificationDestinations },
  { title: "coverage", messages: ["coverage"], options: publicationNotificationDestinations },
] as const;

const messageTypes = messageGroups.flatMap(({ messages }) => [...messages]);

export function PublicationNotificationSettings({
  workspaceId,
  botUsername,
  accountName,
  groupName,
}: {
  workspaceId: string;
  botUsername?: string | null;
  accountName?: string | null;
  groupName?: string | null;
}) {
  const tx = useUiText();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Settings | null>(null);
  const v2 = useIsV2();
  const copy = useDeliveryCopy();
  const Card = v2 ? V2Card : ClassicCard;
  const Button = v2 ? V2Button : ClassicButton;
  const recipients = { TELEGRAM_PRIVATE: accountName, TELEGRAM_GROUP: groupName, IN_APP: null, DISABLED: null };
  const [previewOpen, setPreviewOpen] = useState<false | "all" | keyof PublicationNotificationPreview>(false);
  const [channelId, setChannelId] = useState("");
  const queryKey = publicationNotificationKeys.settings(workspaceId);
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => publicationNotificationsApi.settings(signal),
  });
  const channels = settings.data?.channels ?? [];
  const selectedChannelId = channels.some(({ id }) => id === channelId)
    ? channelId
    : (channels.find(({ iconPresentation }) =>
        iconPresentation?.type === "unicode" && iconPresentation.telegramCustomEmojiId,
      )?.id ?? channels[0]?.id ?? "");
  const preview = useQuery({
    queryKey: publicationNotificationKeys.preview(
      workspaceId,
      selectedChannelId,
    ),
    queryFn: ({ signal }) =>
      publicationNotificationsApi.preview(selectedChannelId, signal),
    enabled: Boolean(previewOpen),
  });
  const save = useMutation({
    mutationFn: publicationNotificationsApi.save,
    onSuccess: (value) => {
      client.setQueryData(queryKey, value);
      setDraft(null);
    },
  });
  const persisted = settings.data;
  const value =
    draft ??
    (persisted && {
      enabled: persisted.enabled,
      excludedChannelIds: persisted.excludedChannelIds,
      coverageDestination: persisted.coverageDestination,
      autopilotDestination: persisted.autopilotDestination,
      autopilotErrorDestination: persisted.autopilotErrorDestination,
      scheduledConfirmationDestination: persisted.scheduledConfirmationDestination ?? "TELEGRAM_PRIVATE",
      publishedConfirmationDestination: persisted.publishedConfirmationDestination ?? "TELEGRAM_PRIVATE",
      publicationCheckDestination: persisted.publicationCheckDestination ?? "TELEGRAM_GROUP",
    });

  return (
    <Card className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        {!v2 && <div>
          <h2 className="text-lg font-semibold text-white">
            {tx("Publication notifications")}
          </h2>
          <p className="mt-1 text-sm text-neutral-400">{copy.hint}</p>
        </div>}
        <Button
          type="button"
          variant={v2 ? "secondary" : "primary"}
          onClick={() => setPreviewOpen("all")}
        >
          <Eye size={16} aria-hidden /> {copy.previewAll}
        </Button>
      </header>
      {settings.isLoading && <LoadingState />}
      {settings.isError && (
        <ErrorState text={copy.loadError} onRetry={() => void settings.refetch()} retryLabel={copy.retry} />
      )}
      {value && (
        <>
          {messageGroups.map(({ title, messages, options }) => (
            <section key={title} aria-label={copy[title]} className="space-y-3">
              {title !== "coverage" || !v2 ? (
                <h3 className="text-sm font-semibold text-white">{copy[title]}</h3>
              ) : null}
              {messages.map((preview) => {
                const field = `${preview}Destination` as const;
                const change = (destination: string) => setDraft({ ...value, [field]: destination });
                return (
                  <div key={field} className={v2 ? "flex items-center gap-2" : "flex flex-wrap items-end gap-2 rounded-lg border border-neutral-800 p-3"}>
                    {v2 ? (
                      <div className="nx-box min-w-0 flex-1">
                        <span>{copy[preview]}</span>
                        <Select aria-label={copy[preview]} value={value[field]} disabled={save.isPending}
                          onChange={(event) => change(event.target.value)}>
                          {options.map((option) => (
                            <option key={option} value={option}>
                              {recipients[option] ? `${copy[option]} · ${recipients[option]}` : copy[option]}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1 text-sm font-medium text-neutral-200">
                        {copy[preview]}
                        <CustomSelect ariaLabel={copy[preview]} className="mt-1" value={value[field]}
                          options={options.map((option) => {
                            const Icon = destinationIcons[option];
                            const label = option === "TELEGRAM_PRIVATE" && accountName
                              ? `${copy[option]} · ${accountName}` : copy[option];
                            return { value: option, label, icon: <Icon size={16} aria-hidden /> };
                          })}
                          searchable={false} disabled={save.isPending} onChange={change}
                        />
                      </div>
                    )}
                    <Button type="button" variant={v2 ? "secondary" : "primary"}
                      onClick={() => setPreviewOpen(preview)} aria-label={`${copy.preview}: ${copy[preview]}`}>
                      <Eye size={16} aria-hidden /> {!v2 && copy.preview}
                    </Button>
                  </div>
                );
              })}
              {title === "daily" && <p className="text-sm text-neutral-400">{copy.checkHint}</p>}
              {title === "coverage" && (
                <>
                  <ToggleRow
                    label={copy.enabled}
                    description={copy.coverageHint}
                    checked={value.enabled}
                    disabled={save.isPending}
                    onChange={(enabled) => setDraft({ ...value, enabled })}
                  />
                  {channels.length > 0 && v2 ? (
                    <div className="space-y-1.5">
                      <p className="text-sm font-medium">{copy.exclude} · {value.excludedChannelIds.length}</p>
                      <MultiSelect ariaLabel={copy.exclude} placeholder={copy.all} searchPlaceholder={copy.search}
                        className="[&>button]:min-h-11 [&>button]:rounded-xl"
                        value={value.excludedChannelIds} disabled={save.isPending}
                        options={channels.map(({ id, title, iconPresentation }) => ({
                          value: id, label: title,
                          icon: <span aria-hidden><OptionIcon iconPresentation={iconPresentation ?? undefined} fallback={title} /></span>,
                        }))}
                        onChange={(excludedChannelIds) => setDraft({ ...value, excludedChannelIds })}
                      />
                    </div>
                  ) : channels.length ? (
                    <details className="rounded-lg border border-neutral-800 p-3">
                      <summary className="cursor-pointer text-sm font-medium text-neutral-200">
                        {value.excludedChannelIds.length
                          ? tx("Channels excluded: {count}", { count: value.excludedChannelIds.length })
                          : tx("All active channels")}
                      </summary>
                      <fieldset
                        className="mt-3 grid max-h-64 gap-1 overflow-auto sm:grid-cols-2"
                        disabled={save.isPending}
                      >
                        <legend className="mb-2 text-sm text-neutral-400">
                          {tx("Clear the check marks of the channels you want to exclude.")}
                        </legend>
                        {channels.map(({ id, title, iconPresentation }) => (
                          <label
                            key={id}
                            className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm text-neutral-200 hover:bg-neutral-800"
                          >
                            <input
                              type="checkbox"
                              className="accent-blue-500"
                              checked={!value.excludedChannelIds.includes(id)}
                              onChange={({ target }) =>
                                setDraft({
                                  ...value,
                                  excludedChannelIds: target.checked
                                    ? value.excludedChannelIds.filter(
                                        (item) => item !== id,
                                      )
                                    : [...value.excludedChannelIds, id],
                                })
                              }
                            />
                            {iconPresentation && (
                              <IconAvatar
                                icon={iconPresentation}
                                size="xs"
                                decorative
                              />
                            )}
                            <span>{title}</span>
                          </label>
                        ))}
                      </fieldset>
                    </details>
                  ) : (
                    <p className="text-sm text-neutral-400">
                      {copy.empty}
                    </p>
                  )}
                </>
              )}
            </section>
          ))}
          {draft && (
            <Button className={v2 ? "sticky bottom-4 w-full justify-center shadow-md" : undefined}
              disabled={save.isPending}
              onClick={() => save.mutate(draft)}
            >
              {save.isPending ? copy.saving : copy.save}
            </Button>
          )}
          {save.isError && (
            <p role="alert" className="text-sm text-rose-300">
              {copy.saveError}
            </p>
          )}
        </>
      )}
      <Modal
        open={Boolean(previewOpen)}
        onClose={() => setPreviewOpen(false)}
        title={copy.example}
        size="xl"
      >
        <div className="space-y-4">
          {channels.length > 0 && (
            <div className="block text-sm font-medium text-neutral-300">
              {copy.channel}
              <CustomSelect
                ariaLabel={copy.channel}
                className="mt-1"
                value={selectedChannelId}
                onChange={setChannelId}
                options={channels.map(({ id, title, iconPresentation }) => ({
                  value: id,
                  label: title,
                  iconPresentation: iconPresentation ?? undefined,
                }))}
              />
            </div>
          )}
          <p className="text-sm text-neutral-400">
            {copy.sample}
          </p>
          {botUsername && accountName && (
            previewOpen === "all" ||
            (previewOpen === "scheduledConfirmation" && value?.scheduledConfirmationDestination === "TELEGRAM_PRIVATE") ||
            (previewOpen === "publishedConfirmation" && value?.publishedConfirmationDestination === "TELEGRAM_PRIVATE")
          ) && (
            <p className="flex items-center gap-2 text-sm text-neutral-300">
              <Bot size={16} aria-hidden />
              @{botUsername.replace(/^@/, "")} → {accountName}
            </p>
          )}
          {preview.isLoading && <LoadingState />}
          {preview.isError && (
            <ErrorState text={copy.previewError} onRetry={() => void preview.refetch()} retryLabel={copy.retry} />
          )}
          {preview.data && (
            <div
              className={
                previewOpen === "all"
                  ? "grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3"
                  : "max-w-lg"
              }
            >
              {messageTypes
                .filter(
                  (type) =>
                    (previewOpen === "all" || type === previewOpen) &&
                    Boolean(preview.data[type]),
                )
                .map((key) => (
                  <MessagePreview
                    key={key}
                    title={copy[key]}
                    lines={preview.data[key]}
                    destination={value?.[`${key}Destination`]}
                  />
                ))}
            </div>
          )}
        </div>
      </Modal>
    </Card>
  );
}
