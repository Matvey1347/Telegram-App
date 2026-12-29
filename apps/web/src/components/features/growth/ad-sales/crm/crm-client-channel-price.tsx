"use client";

import { useId, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CURRENCIES, type TelegramAdvertiserChannel, type TelegramClientLeadPrice } from "@telegram-system/shared";
import { Button, CurrencySelect } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { StepField } from "@/components/ui/v2/step-parts";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { telegramAdSalesApi } from "@/lib/api";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { LinkError } from "./crm-client-link-row";
import { clientLeadPriceKey, useClientChange, useLinkText, type LinkTextKey } from "./crm-client-link-text";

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
export function ClientLeadPrice({ advertiserId, canEdit, compact = false, startEditing = false }: { advertiserId: string; canEdit: boolean; compact?: boolean; startEditing?: boolean }) {
  const v2 = useAppearance().appearance.design === "v2";
  const { data } = useClientLeadPrice(advertiserId, v2);
  return v2 && data ? <LeadPrice advertiserId={advertiserId} price={data} canEdit={canEdit} compact={compact} startEditing={startEditing}
    onSave={(price, currency) => telegramAdSalesApi.setClientLeadPrice(advertiserId, price, currency)} /> : null;
}

/** A channel without a price of its own shows the client's one and can be given its own. */
export function ClientChannelPrice({ channel, canEdit }: { channel: TelegramAdvertiserChannel; canEdit: boolean }) {
  const { data: client } = useClientLeadPrice(channel.advertiserId);
  const own = Boolean(channel.leadUnitPrice);
  const save = (price: string | null, currency: string | null) =>
    telegramAdSalesApi.setAdvertiserChannelLeadPrice(channel.advertiserId, channel.id, price, currency);
  return <LeadPrice advertiserId={channel.advertiserId} price={own || !client?.leadUnitPrice ? { leadUnitPrice: channel.leadUnitPrice ?? null, leadCurrency: channel.leadCurrency ?? null } : client}
    note={!own && client?.leadUnitPrice ? "crmClients.channels.fromClient" : undefined} canEdit={canEdit} onSave={save}
    onReset={own && client?.leadUnitPrice ? () => save(null, null) : undefined} />;
}

function LeadPrice({ advertiserId, price: saved, note, canEdit, onSave, onReset, compact = false, startEditing = false }: {
  advertiserId: string; price: TelegramClientLeadPrice; note?: LinkTextKey; canEdit: boolean; compact?: boolean;
  onSave: (price: string | null, currency: string | null) => Promise<unknown>; onReset?: () => Promise<unknown>; startEditing?: boolean;
}) {
  const { t } = useLinkText(), change = useClientChange(advertiserId);
  const locale = useOptionalI18n()?.locale;
  const display = useFinanceDisplay();
  const priceId = useId();
  const firstCurrency = () => saved.leadCurrency ?? (compact ? display.currency ?? display.primaryCurrency ?? "UAH" : "");
  const [editing, setEditing] = useState(startEditing && canEdit), [price, setPrice] = useState(saved.leadUnitPrice ?? "");
  const [currency, setCurrency] = useState(firstCurrency);
  const currencies = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [...CURRENCIES];
  const normalized = price.trim().replace(",", ".");
  const valid = !normalized || (/^\d{1,13}(?:\.\d{1,2})?$/.test(normalized) && /[1-9]/.test(normalized) && Boolean(currency));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    change.mutate(() => onSave(normalized || null, normalized ? currency : null), { onSuccess: () => setEditing(false) });
  };
  if (!editing) return <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
    <span>{t("crmClients.channels.leadPrice")}: {saved.leadUnitPrice ? moneyLabel(saved.leadUnitPrice, saved.leadCurrency, locale) : "—"}{note ? ` · ${t(note)}` : null}</span>
    {canEdit && <button type="button" className="text-blue-300" onClick={() => { change.reset(); setPrice(saved.leadUnitPrice ?? ""); setCurrency(firstCurrency()); setEditing(true); }}>{t("crmClients.channels.editLeadPrice")}</button>}
    {canEdit && onReset && <button type="button" className="text-blue-300" disabled={change.isPending} onClick={() => change.mutate(onReset)}>{t("crmClients.channels.useClientPrice")}</button>}
    <LinkError errorKey={change.errorKey} />
  </div>;
  return <form className="grid gap-2" onSubmit={save}>
    {compact ? <StepField label={t("crmClients.channels.leadPrice")}>
      <CurrencyAmountInput id={priceId} aria-label={t("crmClients.channels.leadPrice")} inputMode="decimal" currency={currency} value={price} onChange={event => setPrice(event.target.value)} />
    </StepField> : <>
      <StepField label={t("crmClients.channels.leadPrice")}>
        <CurrencyAmountInput id={priceId} aria-label={t("crmClients.channels.leadPrice")} inputMode="decimal" currency={currency} value={price} onChange={event => setPrice(event.target.value)} />
      </StepField>
      <StepField label={t("crmClients.channels.currency")} plain>
        <CurrencySelect ariaLabel={t("crmClients.channels.currency")} value={currency} onChange={setCurrency} currencies={currencies}
          placeholder={t("crmClients.channels.currency")} emptyLabel={t("crmClients.channels.noCurrency")} />
      </StepField>
    </>}
    <div className="flex gap-2"><Button type="submit" disabled={!valid || change.isPending}>{t("crmClients.channels.saveLeadPrice")}</Button>
      <Button type="button" variant="secondary" onClick={() => setEditing(false)}>{t("crmClients.links.cancel")}</Button></div>
    <LinkError errorKey={change.errorKey} />
  </form>;
}
