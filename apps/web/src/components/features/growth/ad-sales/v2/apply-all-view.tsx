"use client";

import { useState } from "react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { Chip, StepField, StepHint } from "@/components/ui/v2/step-parts";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { useDealText } from "../../use-deal-text";
import type { AdSaleApplyAllChanges } from "../ad-sale-deal-placement-actions";
import { commonAdSaleFormats } from "../ad-sale-placement-draft";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { canCancelPlacement } from "./placement-stage";
import { TopChoice } from "./top-choice";
import { usePending } from "./use-pending";
import { ViewFooter } from "./view-footer";

/** The placements a change for all may still touch: what is out, cancelled or whose time has passed keeps its time. */
export const placementsAhead = (sale: DealOverviewProps["sale"], now: number) =>
  sale.placements.filter((placement) => canCancelPlacement(placement) && Date.parse(placement.scheduledAt) > now);

/** «Для всех размещений»: one date, time or format; an empty field changes nothing. */
export function ApplyAllView({ overview, onSave, onPending }: {
  overview: DealOverviewProps; onSave: (changes: AdSaleApplyAllChanges) => Promise<void>; onPending?: (pending: boolean) => void;
}) {
  const { t, locale } = useDealText();
  const { sale, productsByChannelId } = overview;
  const [changes, setChanges] = useState<AdSaleApplyAllChanges>({});
  const [now] = useState(() => Date.now());
  const ahead = placementsAhead(sale, now);
  const zones = new Set(ahead.map((placement) => placement.timezone));
  // Placements of different zones go out at one moment, so its clock is named.
  const timezone = zones.size > 1 ? overview.paymentTimezone ?? ahead[0].timezone : undefined;
  const formats = commonAdSaleFormats({ channelIds: ahead.map((placement) => placement.telegramChannelId), productsByChannelId });
  const change = (patch: AdSaleApplyAllChanges) => setChanges((current) => ({ ...current, ...patch }));
  const chosen = Object.fromEntries(Object.entries(changes).filter(([, value]) => value)) as AdSaleApplyAllChanges;
  usePending(Object.keys(chosen).length > 0, onPending);
  return <>
    <StepHint>{t("dealCard.all.scope", { count: ahead.length })}</StepHint>
    {timezone && <StepHint>{t("dealCard.all.timezone", { timezone })}</StepHint>}
    {formats.length > 0 && <div role="group" aria-label={t("dealCard.placement.format")} className="nx-chips my-3">
      {formats.map((format) => <Chip key={format.id} on={changes.formatName === format.name}
        onClick={() => change({ formatName: changes.formatName === format.name ? undefined : format.name })}>{adProductLabel(format.name, locale === "ru")}</Chip>)}
    </div>}
    <TopChoice startOpen minutes={changes.topMinutes} onChange={(topMinutes) => change({ topMinutes })} />
    <div className="mt-3">
      <StepField label={t("dealCard.placement.date")} plain>
        <DateInput aria-label={t("dealCard.all.date")} triggerLabel={t("dealCard.placement.pickDate", { label: t("dealCard.all.date") })}
          value={changes.date ?? ""} onChange={(event) => change({ date: event.target.value })} />
      </StepField>
      <StepField label={t("dealCard.placement.time")}>
        <TimeInput aria-label={t("dealCard.all.time")} placeholder={t("dealCard.placement.timePlaceholder")}
          value={changes.time ?? ""} onChange={(event) => change({ time: event.target.value })} />
      </StepField>
    </div>
    <ViewFooter error={overview.error} loading={overview.saving} disabled={!Object.keys(chosen).length}
      onClick={() => void onSave({ ...chosen, ...(timezone && { timezone }), placementIds: placementsAhead(sale, Date.now()).map((placement) => placement.id) })}>{t("dealCard.all.apply")}</ViewFooter>
  </>;
}
