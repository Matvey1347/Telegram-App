"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CrmContactDetail,
  TelegramAdvertiserContact,
} from "@telegram-system/shared";
import { Button, CustomSelect, Input } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { safeContactUrl } from "./manual/safe-contact-url";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { useAppearance } from "@/providers/appearance-provider";
import { StepField } from "@/components/ui/v2/step-parts";
import {
  CrmContactChannelMark,
  type CrmContactChannelName,
} from "./crm-contact-channel-mark";

import { useContactInfoText } from "./crm-contact-info-text";

const channels = [
  { label: "Telegram", type: "TELEGRAM_USERNAME" },
  { label: "Instagram", type: "INSTAGRAM" },
  { label: "WhatsApp", type: "OTHER" },
  { label: "Threads", type: "OTHER" },
] as const;

type ChannelType = (typeof channels)[number]["type"];

function ContactField({ v2, label, plain, children }: { v2: boolean; label: string; plain?: boolean; children: ReactNode }) {
  return v2 ? <StepField label={label} plain={plain}>{children}</StepField> : children;
}

function presentation(
  contact: Pick<TelegramAdvertiserContact, "type" | "label">,
) {
  if (contact.type === "INSTAGRAM") return channels[1];
  const configured = channels.find((item) => item.label === contact.label);
  if (configured) return configured;
  if (contact.type === "TELEGRAM_USERNAME") return channels[0];
  return { label: contact.label || "Other", type: contact.type };
}

export function CrmContactChannels({
  contactId,
  canEdit,
  telegramUsername,
  peerUsername,
  initialChannels,
}: {
  contactId: string;
  canEdit: boolean;
  telegramUsername?: CrmContactDetail["telegramUsername"];
  peerUsername?: string | null;
  initialChannels?: CrmContactDetail["contactChannels"];
}) {
  const t = useContactInfoText();
  const v2 = useAppearance().appearance.design === "v2";
  const queryClient = useQueryClient();
  const [channelLabel, setChannelLabel] = useState("Instagram");
  const [value, setValue] = useState("");
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 300000,
  });
  const details = useQuery({
    queryKey: [
      "telegram-advertiser",
      me.data?.workspace.id,
      contactId,
      "contact-channels",
    ],
    queryFn: () => telegramAdSalesApi.getAdvertiser(contactId),
    enabled: !!me.data?.workspace.id && !initialChannels,
  });
  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: telegramCrmKeys.contactDetail(contactId),
      exact: true,
    });
    await queryClient.invalidateQueries({
      queryKey: [
        "telegram-advertiser",
        me.data?.workspace.id,
        contactId,
        "contact-channels",
      ],
    });
  };
  const add = useMutation({
    mutationFn: (payload: {
      label: string;
      value: string;
      type: ChannelType;
      isPrimary?: boolean;
    }) =>
      telegramAdSalesApi.addAdvertiserContact(contactId, {
        label: payload.label,
        value: payload.value,
        type: payload.type,
        isPrimary: payload.isPrimary,
      }),
    onSuccess: () => {
      setValue("");
      void refresh();
    },
  });
  const setPrimary = useMutation({
    mutationFn: (channelId: string) =>
      telegramAdSalesApi.setPrimaryAdvertiserContact(contactId, channelId),
    onSuccess: () => void refresh(),
  });
  const contactChannels = useMemo(
    () => details.data?.contacts ?? initialChannels ?? [],
    [details.data?.contacts, initialChannels],
  );
  const availableChannels = useMemo(
    () =>
      channels.filter(
        (channel) =>
          !contactChannels.some(
            (contact) => presentation(contact).label === channel.label,
          ),
      ),
    [contactChannels],
  );
  const selected =
    availableChannels.find((item) => item.label === channelLabel) ??
    availableChannels[0];
  const detectedTelegram =
    telegramUsername?.replace(/^@+/, "") ||
    peerUsername?.replace(/^@+/, "") ||
    null;

  return (
    <section className="space-y-3 border-t border-neutral-800 pt-4">
      <div>
        <h3 className="text-sm font-semibold text-white">{t("crmClients.info.channels")}</h3>
        <p className="text-xs text-neutral-500">
          {t("crmClients.info.channelsHint")}
        </p>
      </div>
      <div className="space-y-2">
        {contactChannels.map((contact) => {
          const item = presentation(contact);
          const href = safeContactUrl(contact.type, contact.value);
          return (
            <div
              key={contact.id}
              className="flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2"
            >
              <CrmContactChannelMark
                channel={item.label as CrmContactChannelName}
                className="h-5 w-5 shrink-0"
              />
              <span className="w-20 text-sm text-neutral-300">
                {item.label === "Other" ? t("crmClients.info.other") : item.label}
              </span>
              <div className="min-w-0 flex-1 break-all text-sm">
                {href ? (
                  <a
                    className="text-sky-300 hover:underline"
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {contact.value}
                  </a>
                ) : (
                  <span>{contact.value}</span>
                )}
              </div>
              <Button
                type="button"
                variant={contact.isPrimary ? "primary" : "secondary"}
                className="h-8 px-2 text-xs"
                disabled={!canEdit || contact.isPrimary || setPrimary.isPending}
                onClick={() => setPrimary.mutate(contact.id)}
              >
                {contact.isPrimary ? t("crmClients.info.active") : t("crmClients.info.setActive")}
              </Button>
            </div>
          );
        })}
      </div>
      {canEdit &&
      detectedTelegram &&
      !contactChannels.some((c) => c.type === "TELEGRAM_USERNAME") ? (
        <Button
          variant="secondary"
          disabled={add.isPending}
          onClick={() =>
            add.mutate({
              label: "Telegram",
              value: detectedTelegram,
              type: "TELEGRAM_USERNAME",
              isPrimary: contactChannels.length === 0,
            })
          }
        >
          {t("crmClients.info.addTelegram")}
        </Button>
      ) : null}
      {add.isError || setPrimary.isError ? (
        <p role="alert" className="text-xs text-amber-200">
          {t("crmClients.info.channelError")}
        </p>
      ) : null}
      {canEdit && selected ? (
        <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
          <ContactField v2={v2} label={t("crmClients.info.channel")} plain><CustomSelect
            value={selected.label}
            onChange={setChannelLabel}
            ariaLabel={t("crmClients.info.channel")}
            searchable={false}
            options={availableChannels.map((item) => ({
              value: item.label,
              label: item.label,
              icon: (
                <CrmContactChannelMark
                  channel={item.label}
                  className="h-5 w-5"
                />
              ),
            }))}
          /></ContactField>
          <ContactField v2={v2} label={t("crmClients.info.channelLink")}><Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t("crmClients.info.profilePlaceholder")}
            aria-label={t("crmClients.info.channelLink")}
          /></ContactField>
          <Button
            type="button"
            className={v2 ? "sm:mt-2 sm:h-[46px]" : undefined}
            disabled={!value.trim() || add.isPending}
            onClick={() =>
              add.mutate({
                label: selected.label,
                value: value.trim(),
                type: selected.type,
                isPrimary: contactChannels.length === 0,
              })
            }
          >
            {add.isPending ? t("crmClients.info.adding") : t("common.add")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
