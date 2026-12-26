"use client";

import { useId, useState, type FormEvent } from "react";
import { CURRENCIES, type TelegramAdvertiserChannel } from "@telegram-system/shared";
import { Button, CurrencySelect } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { telegramAdSalesApi } from "@/lib/api";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { LinkError } from "./crm-client-link-row";
import { useClientChange, useLinkText } from "./crm-client-link-text";

export function ClientChannelPrice({ channel, canEdit }: { channel: TelegramAdvertiserChannel; canEdit: boolean }) {
  const { t } = useLinkText(), change = useClientChange(channel.advertiserId);
  const locale = useOptionalI18n()?.locale;
  const priceId = useId();
  const [editing, setEditing] = useState(false), [price, setPrice] = useState(channel.leadUnitPrice ?? "");
  const [currency, setCurrency] = useState(channel.leadCurrency ?? "");
  const currencies = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [...CURRENCIES];
  const normalized = price.trim().replace(",", ".");
  const valid = !normalized || (/^\d{1,13}(?:\.\d{1,2})?$/.test(normalized) && /[1-9]/.test(normalized) && Boolean(currency));
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    change.mutate(() => telegramAdSalesApi.setAdvertiserChannelLeadPrice(channel.advertiserId, channel.id, normalized || null, normalized ? currency : null),
      { onSuccess: () => setEditing(false) });
  };
  if (!editing) return <div className="flex items-center gap-2 text-xs text-neutral-400">
    <span>{t("crmClients.channels.leadPrice")}: {channel.leadUnitPrice ? moneyLabel(channel.leadUnitPrice, channel.leadCurrency, locale) : "—"}</span>
    {canEdit && <button type="button" className="text-blue-300" onClick={() => { setPrice(channel.leadUnitPrice ?? ""); setCurrency(channel.leadCurrency ?? ""); setEditing(true); }}>{t("crmClients.channels.editLeadPrice")}</button>}
  </div>;
  return <form className="grid gap-2" onSubmit={save}>
    <label htmlFor={priceId} className="text-xs text-neutral-400">{t("crmClients.channels.leadPrice")}</label>
    <CurrencyAmountInput id={priceId} aria-label={t("crmClients.channels.leadPrice")} inputMode="decimal" currency={currency} value={price} onChange={event => setPrice(event.target.value)} />
    <CurrencySelect ariaLabel={t("crmClients.channels.currency")} value={currency} onChange={setCurrency} currencies={currencies}
      placeholder={t("crmClients.channels.currency")} emptyLabel={t("crmClients.channels.noCurrency")} />
    <div className="flex gap-2"><Button type="submit" disabled={!valid || change.isPending}>{t("crmClients.channels.saveLeadPrice")}</Button>
      <Button type="button" variant="secondary" onClick={() => setEditing(false)}>{t("crmClients.links.cancel")}</Button></div>
    <LinkError errorKey={change.errorKey} />
  </form>;
}
