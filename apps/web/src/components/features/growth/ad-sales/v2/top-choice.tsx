"use client";

import { useState } from "react";
import { IntegerInput } from "@/components/ui/integer-input";
import { Chip, StepField } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";

const HOURS = [1, 2, 3];

/**
 * How long the ad stays on top. One hour is the default, so the choice is folded until «Редактировать»;
 * `minutes` undefined means nothing is chosen (a change for several placements).
 */
export function TopChoice({ minutes, onChange, startOpen = false }: { minutes?: number; onChange: (minutes: number) => void; startOpen?: boolean }) {
  const { t } = useDealText();
  const [open, setOpen] = useState(startOpen);
  const [own, setOwn] = useState<string>();
  const custom = own !== undefined || minutes !== undefined && !HOURS.includes(minutes / 60);
  const time = minutes === undefined ? "" : minutes % 60 ? t("dealCard.top.minutes", { count: minutes }) : t("dealCard.top.hours", { count: minutes / 60 });
  if (!open) return <p className="mt-2 flex min-h-11 items-center justify-between gap-3 text-[15px] text-neutral-300">
    <span>{t("dealCard.top.value", { time })}</span>
    <button type="button" className="min-h-11 shrink-0 font-[600] text-blue-300" onClick={() => setOpen(true)}>{t("dealCard.top.edit")}</button>
  </p>;
  return <>
    <div role="group" aria-label={t("dealCard.top.label")} className="nx-chips mt-2">
      {HOURS.map((hours) => <Chip key={hours} on={!custom && minutes === hours * 60}
        onClick={() => { setOwn(undefined); onChange(hours * 60); }}>{t("dealCard.top.hours", { count: hours })}</Chip>)}
      <Chip on={custom} onClick={() => setOwn(own ?? "")}>{t("dealCard.top.own")}</Chip>
    </div>
    {custom && <div className="mt-2"><StepField label={t("dealCard.top.label")}>
      <IntegerInput min={1} max={24} aria-label={t("dealCard.top.ownField")}
        value={own ?? (minutes === undefined || minutes % 60 ? "" : String(minutes / 60))}
        onChange={(event) => {
          setOwn(event.target.value);
          const hours = Number(event.target.value);
          if (hours >= 1 && hours <= 24) onChange(hours * 60);
        }} />
    </StepField></div>}
  </>;
}
