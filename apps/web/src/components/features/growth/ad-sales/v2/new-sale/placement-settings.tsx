"use client";

import { DateInput, TimeInput } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepFold, StepHint } from "@/components/ui/v2/step-parts";
import type { TelegramChannel } from "@/lib/api";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { useI18n } from "@/providers/i18n-provider";
import { applyProductToPlacement } from "../../ad-sale-placement-draft";
import { isTimeOpen, isTimeUnanswered, isTimeUnconfirmed } from "../../ad-sale-placement-time";
import type { SalePlacementDraft } from "../../ad-sale-types";
import { isPriceWrong, isTimeWrong } from "./sale-problems";
import { isDate, type NewSale } from "./shared";
import { channelName } from "@/lib/channel-name";

export function updatePlacement(sale: NewSale, key: string, change: (placement: SalePlacementDraft) => SalePlacementDraft) {
  sale.setPlacements(current => current.map(placement => placement.key === key ? change(placement) : placement));
}

/** Date, time, format and price of every single placement. */
export function PlacementSettings({ sale, channels, prices, onEdit }: { sale: NewSale; channels: TelegramChannel[]; prices: boolean; onEdit: () => void }) {
  const { t, locale } = useI18n();
  const update = (key: string, change: (placement: SalePlacementDraft) => SalePlacementDraft) => { onEdit(); updatePlacement(sale, key, change); };
  if (!sale.placements.length) return null;
  // Each question marks only what it refuses itself: the price step the sums, the time step the times.
  const wrongTime = (item: SalePlacementDraft) => !prices && isTimeWrong(item), wrongPrice = (item: SalePlacementDraft) => prices && isPriceWrong(sale, item);
  return <StepFold invalid={sale.placements.some(item => wrongTime(item) || wrongPrice(item))} title={t("newSale.eachPlacement", { count: sale.placements.length })}>
    {sale.placements.map(placement => {
      const channel = channels.find(item => item.id === placement.channelId);
      const name = channel ? channelName(channel.title) : placement.channelId, label = (what: string) => `${what}: ${name}, ${placement.date}`;
      const products = sale.productsByChannelId[placement.channelId] ?? [];
      return <section key={placement.key} aria-label={`${name}, ${placement.date}`} className="border-t border-neutral-800 py-3">
        <div className="mb-2 flex items-center gap-2 text-[15px] font-[600]"><StepAvatar size="sm" name={name} url={channel?.photoUrl} channel />{name}</div>
        <div className="grid grid-cols-2 gap-x-2">
          <StepField label={t("newSale.date")} plain invalid={wrongTime(placement) && !isDate(placement.date)}><DateInput aria-label={label(t("newSale.date"))} value={placement.date} onChange={event => { sale.setDayChosen(true); update(placement.key, item => ({
            ...item, date: event.target.value, inventoryOpportunityKey: null, telegramPostId: null,
            // A suggested time was free on the old day only.
            autoTime: isTimeOpen(item) ? { time: item.time, free: false } : isTimeUnconfirmed(item) ? undefined : null })); }} /></StepField>
          <StepField label={t("newSale.time")} invalid={wrongTime(placement) && isDate(placement.date)}><TimeInput noIcon aria-label={label(t("newSale.time"))} value={isTimeUnanswered(placement) ? "" : placement.time}
            onChange={event => update(placement.key, item => ({ ...item, time: event.target.value, autoTime: null }))} /></StepField>
          <StepField label={t("newSale.format")} plain><Select aria-label={label(t("newSale.format"))} value={placement.productId} onChange={event => update(placement.key,
            item => applyProductToPlacement(item, products.find(product => product.id === event.target.value)))}>
            <option value="">{t("newSale.defaultFormat")}</option>
            {products.map(product => <option key={product.id} value={product.id}>{adProductLabel(product.name, locale === "ru")}</option>)}
          </Select></StepField>
          {prices && <StepField label={t("newSale.total")} invalid={wrongPrice(placement)}><CurrencyAmountInput currency={currencyLabel(sale.unknownAccount ? "" : sale.paymentCurrency, locale)} aria-label={label(t("newSale.total"))} inputMode="decimal" value={placement.agreedPrice} onChange={event => {
            // The same rule as in the classic window: a price typed by hand defines the total.
            if (sale.networkPricing.mode === "total") sale.networkPricing.setMode("per-placement");
            update(placement.key, item => ({ ...item, agreedPrice: event.target.value, agreedPriceManuallyEdited: true }));
          }} /></StepField>}
        </div>
        {placement.conflict && <p role="alert" className="mt-2 text-sm text-rose-300">{placement.conflict}</p>}
      </section>;
    })}
    {prices && <StepHint>{t(sale.networkPricing.mode === "total" ? "newSale.totalShared" : "newSale.totalFromPrices")}</StepHint>}
  </StepFold>;
}
