"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CURRENCIES, type TelegramAdvertiserChannel, type TelegramClientLeadPrice } from "@telegram-system/shared";
import { Button, CurrencySelect, Input } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { StepField } from "@/components/ui/v2/step-parts";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { telegramAdSalesApi } from "@/lib/api";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { PromoTypeSelect } from "../../ad-campaigns/promo-type-select";
import { CrmDetailRow } from "./crm-detail-row";
import { LinkError } from "./crm-client-link-row";
import { channelCreativesKey, clientChannelsKey, clientLeadPriceKey, clientLinksKey, linkErrorKey, useLinkText } from "./crm-client-link-text";

/** The client's price; an API without it answers 404 and `data` stays empty. */
export function useClientLeadPrice(advertiserId: string, enabled = true) {
  return useQuery({
    queryKey: clientLeadPriceKey(advertiserId),
    queryFn: () => telegramAdSalesApi.getClientLeadPrice(advertiserId),
    enabled: enabled && Boolean(advertiserId),
    retry: false,
  });
}

/** One price for all of the client's channels, set even before there is a channel. */
export function ClientLeadPrice({ advertiserId, canEdit, compact = false }: { advertiserId: string; canEdit: boolean; compact?: boolean }) {
  const v2 = useAppearance().appearance.design === "v2";
  const { data } = useClientLeadPrice(advertiserId, v2);
  const { t } = useLinkText();
  const locale = useOptionalI18n()?.locale;
  const [editing, setEditing] = useState(false);
  if (!v2 || !data) return null;
  if (editing && canEdit) return <PriceEditor advertiserId={advertiserId} saved={data} compact={compact} close={() => setEditing(false)} />;
  return <CrmDetailRow label={t("crmClients.channels.leadPrice")} onToggle={canEdit ? () => setEditing(true) : undefined}
    value={<strong className="text-xl font-semibold tabular-nums wrap-anywhere">{moneyLabel(data.leadUnitPrice, data.leadCurrency, locale)}</strong>} />;
}

export function ClientChannelPrice({ channel, close }: { channel: TelegramAdvertiserChannel; close?: () => void }) {
  const { t } = useLinkText();
  const locale = useOptionalI18n()?.locale;
  if (close) return <PriceEditor advertiserId={channel.advertiserId} channel={channel} close={close}
    saved={{ leadUnitPrice: channel.leadUnitPrice ?? null, leadCurrency: channel.leadCurrency ?? null }} />;
  return channel.leadUnitPrice ? <p className="text-sm text-neutral-300">
    {t("crmClients.channels.leadPrice")}: <strong>{moneyLabel(channel.leadUnitPrice, channel.leadCurrency, locale)}</strong>
  </p> : null;
}

function PriceEditor({ advertiserId, saved, channel, compact, close }: {
  advertiserId: string; saved: TelegramClientLeadPrice; channel?: TelegramAdvertiserChannel; compact?: boolean; close: () => void;
}) {
  const { t } = useLinkText();
  const client = useQueryClient();
  const display = useFinanceDisplay();
  const [title, setTitle] = useState(channel?.title ?? "");
  const [price, setPrice] = useState(saved.leadUnitPrice ?? "");
  const [promoType, setPromoType] = useState(channel?.promoType ?? "");
  const [currency, setCurrency] = useState(() => {
    const clientCurrency = channel && client.getQueryData<TelegramClientLeadPrice>(clientLeadPriceKey(advertiserId))?.leadCurrency;
    return saved.leadCurrency ?? clientCurrency ?? (compact || channel ? display.currency ?? display.primaryCurrency ?? "UAH" : "");
  });
  const normalized = price.trim().replace(",", ".");
  const valid = (!channel || title.trim()) && (!normalized || (/^\d{1,13}(?:\.\d{1,2})?$/.test(normalized) && /[1-9]/.test(normalized) && Boolean(currency)));
  const change = useMutation({
    mutationFn: async () => {
      const amount = normalized || null, code = amount ? currency : null;
      if (!channel) {
        const updated = await telegramAdSalesApi.setClientLeadPrice(advertiserId, amount, code);
        client.setQueryData(clientLeadPriceKey(advertiserId), updated);
        return;
      }
      const key = [...clientChannelsKey(advertiserId), false];
      const replace = (updated: TelegramAdvertiserChannel) =>
        client.setQueryData<TelegramAdvertiserChannel[]>(key, rows => rows?.map(row => row.id === updated.id ? updated : row));
      // The API saves these independently. Keep the new name even if the price needs a retry.
      if (title.trim() !== channel.title) {
        replace(await telegramAdSalesApi.renameAdvertiserChannel(advertiserId, channel.id, title.trim()));
        void client.invalidateQueries({ queryKey: clientLinksKey(advertiserId) });
      }
      if (promoType !== (channel.promoType ?? "")) {
        const creatives = await telegramAdSalesApi.setAdvertiserChannelPromoType(advertiserId, channel.id, promoType || null);
        client.setQueryData(channelCreativesKey(advertiserId, channel.id), creatives);
        client.setQueryData<TelegramAdvertiserChannel[]>(key, rows =>
          rows?.map(row => row.id === channel.id ? { ...row, promoType: creatives.promoType } : row));
      }
      if (amount !== saved.leadUnitPrice || code !== saved.leadCurrency)
        replace(await telegramAdSalesApi.setAdvertiserChannelLeadPrice(advertiserId, channel.id, amount, code));
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
      close();
    },
  });
  return <form onSubmit={event => {
    event.preventDefault();
    if (valid && !change.isPending) change.mutate();
  }}>
    <fieldset className="grid min-w-0 gap-2" disabled={change.isPending}>
      {channel && <StepField label={t("crmClients.channels.name")}>
        <Input value={title} maxLength={160} aria-label={t("crmClients.channels.name")} onChange={event => setTitle(event.target.value)} />
      </StepField>}
      {channel?.promoType !== undefined && <StepField label={t("crmClients.channels.promoType")} hint={t("crmClients.channels.promoTypeHint")} plain>
        <PromoTypeSelect label={t("crmClients.channels.promoType")} emptyLabel={t("crmClients.channels.anyPromoType")} value={promoType} onChange={setPromoType} />
      </StepField>}
      <StepField label={t("crmClients.channels.leadPrice")}>
        <CurrencyAmountInput aria-label={t("crmClients.channels.leadPrice")} inputMode="decimal" currency={currency} value={price} onChange={event => setPrice(event.target.value)} />
      </StepField>
      {!compact && <StepField label={t("crmClients.channels.currency")} plain>
        <CurrencySelect ariaLabel={t("crmClients.channels.currency")} value={currency} onChange={setCurrency}
          currencies={typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [...CURRENCIES]}
          placeholder={t("crmClients.channels.currency")} emptyLabel={t("crmClients.channels.noCurrency")} />
      </StepField>}
      {channel && saved.leadUnitPrice && <button className="text-left text-sm text-blue-300" type="button" onClick={() => setPrice("")}>{t("crmClients.channels.useClientPrice")}</button>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid || change.isPending}>{t(channel ? "crmClients.links.save" : "crmClients.channels.saveLeadPrice")}</Button>
        <Button type="button" variant="secondary" disabled={change.isPending} onClick={close}>{t("crmClients.links.cancel")}</Button>
      </div>
    </fieldset>
    <LinkError errorKey={linkErrorKey(change.error)} />
  </form>;
}
