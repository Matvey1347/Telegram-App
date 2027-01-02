"use client";

import { Check, ExternalLink, Layers } from "lucide-react";
import { Button, FormError, ToggleRow } from "@/components/ui/primitives";
import { StepSwitch } from "@/components/ui/v2/step-parts";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import type { PromoBatch } from "./use-promo-batch";

export function PromoBatchSwitch({ batch }: { batch: PromoBatch }) {
  const { t } = useI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const label = t("ads.promo_batch_switch"), hint = t("ads.promo_batch_switch_hint");
  // One batch at a time: while it is waited for, the switch gives its place to the way back to it.
  if (batch.aside)
    return <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-400">
      {t("ads.promo_batch_waiting")}
      <Button variant="secondary" type="button" onClick={() => batch.setAside(false)}>{t("ads.promo_batch_show")}</Button>
    </div>;
  const control = v2
    ? <StepSwitch Icon={Layers} label={label} caption={hint} checked={batch.on} onChange={batch.setOn} />
    : <ToggleRow switchRole label={label} description={hint} checked={batch.on} onChange={batch.setOn} />;
  return <div className="space-y-2">{control}{batch.error ? <FormError message={batch.error} /> : null}</div>;
}

/** Stands where the post is: the posts of a batch come only from the bot. */
export function PromoBatchHint({ title, connected, loading }: { title: string; connected: boolean; loading: boolean }) {
  const { t } = useI18n();
  const name = title.trim();
  return <div className="space-y-2 rounded-xl border border-neutral-800 p-3 text-sm text-neutral-400 wrap-anywhere">
    <p>{t("ads.promo_batch_hint")}</p>
    {name ? <p>{t("ads.promo_batch_names", { first: `${name} 1`, second: `${name} 2` })}</p> : null}
    {!connected && !loading ? <p className="text-amber-300">{t("ads.promo_bot_connect")}</p> : null}
  </div>;
}

/** The batch after it was handed to the bot: the wait, then the promos that were created. */
export function PromoBatchProgress({ batch, onClose }: { batch: PromoBatch; onClose: () => void }) {
  const { t } = useI18n();
  if (batch.stage === "done")
    return <div className="space-y-4" role="status">
      <h3 className="text-base font-semibold text-neutral-100">{t("ads.promo_batch_created", { count: batch.created.length })}</h3>
      <ul className="max-h-72 space-y-1 overflow-y-auto text-sm text-neutral-300">
        {batch.created.map((title, index) => <li key={index} className="flex gap-2 wrap-anywhere"><Check size={16} aria-hidden className="mt-0.5 shrink-0 text-emerald-500" />{title}</li>)}
      </ul>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" type="button" onClick={batch.again}>{t("ads.promo_batch_more")}</Button>
        <Button type="button" onClick={onClose}>{t("ads.promo_batch_done")}</Button>
      </div>
    </div>;
  return <div className="space-y-4">
    <div role="status">
      <h3 className="text-base font-semibold text-neutral-100">{t("ads.promo_batch_waiting")}</h3>
      <p className="mt-1 text-sm text-neutral-400">{t("ads.promo_batch_waiting_hint")}</p>
    </div>
    {batch.botUrl ? <a href={batch.botUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-2 font-medium text-emerald-500 hover:underline">{t("ads.promo_batch_open_bot")} <ExternalLink size={16} aria-hidden /></a> : null}
    {batch.error ? <FormError message={batch.error} /> : null}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" type="button" disabled={batch.starting} onClick={() => batch.setAside(true)}>{t("ads.promo_batch_aside")}</Button>
      <Button variant="secondary" type="button" disabled={batch.starting} onClick={batch.cancel}>{t("ads.promo_batch_cancel")}</Button>
      <Button type="button" disabled={batch.starting} onClick={batch.check}>{t("ads.promo_batch_check")}</Button>
    </div>
  </div>;
}
