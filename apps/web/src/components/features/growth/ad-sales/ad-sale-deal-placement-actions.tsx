"use client";

import { useMemo, useState } from "react";
import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { Pencil } from "lucide-react";
import { Button, CustomSelect, DateInput, TimeInput } from "@/components/ui/primitives";
import { publicWebEnvironment } from "@/config/public-env";
import { placementProductLabel } from "./ad-placement-lifecycle";
import { chosenFormatId } from "./ad-format-choice";
import { commonAdSaleFormats } from "./ad-sale-placement-draft";
import { useDealText } from "../use-deal-text";
import type { PlacementDraft } from "./ad-sales-sale-detail-editors";

export type AdSaleApplyAllChanges = {
  formatName?: string;
  /** Minutes on top for every placement still ahead. */
  topMinutes?: number;
  date?: string;
  time?: string;
  /** Only these placements; every placement without it. */
  placementIds?: string[];
  /** The zone the date and time are typed in: every placement moves to that one moment. Without it each keeps its own zone. */
  timezone?: string;
};

/** One edit of the shared post reaches every placement only when each of them has its own system post. */
export const sharesOnePost = (sale: TelegramAdSale) =>
  sale.placements.length > 1 &&
  sale.placements.every((placement) => placement.managedPostId && placement.managedPost);

type OperatorPlacementAction = "publish" | "reconcile-published";

export function AdSaleDealPlacementActions({
  sale,
  productsByChannelId,
  saving,
  onApplyAll,
  drafts,
  onSharedPost,
  onOperatorAction,
}: {
  sale: TelegramAdSale;
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  saving: boolean;
  onApplyAll: (changes: AdSaleApplyAllChanges) => void;
  drafts: PlacementDraft[];
  onSharedPost?: () => void;
  onOperatorAction?: (action: OperatorPlacementAction, placement: TelegramAdSale["placements"][number]) => Promise<void>;
}) {
  const { t } = useDealText();
  const firstPlacement = sale.placements[0];
  const [operatorError, setOperatorError] = useState("");
  const [operatorBusy, setOperatorBusy] = useState(false);
  const date = drafts[0]?.date ?? "";
  const time = drafts[0]?.time ?? "";
  const formats = useMemo(
    () =>
      commonAdSaleFormats({
        channelIds: sale.placements.map((placement) => placement.telegramChannelId),
        productsByChannelId,
      }),
    [productsByChannelId, sale.placements],
  );
  const commonSelectedFormat = useMemo(() => {
    const names = sale.placements.map((placement) => {
      const products = productsByChannelId[placement.telegramChannelId] ?? [];
      const chosen = chosenFormatId(drafts.find((draft) => draft.id === placement.id)?.telegramAdProductId ?? "", products);
      const product = products.find((item) => item.id === chosen);
      return product ? placementProductLabel(placement, product) : "";
    });
    return formats.some((format) => format.name === names[0]) && names.every((name) => name === names[0])
      ? names[0]
      : "";
  }, [drafts, formats, productsByChannelId, sale.placements]);
  const canEditSharedPost = Boolean(onSharedPost) && sharesOnePost(sale);
  if (publicWebEnvironment.liveMode === "operator") {
    const post = firstPlacement?.managedPost;
    if (sale.placements.length !== 1 || !post || !onOperatorAction) return null;
    const editable = post.status === "DRAFT" || post.status === "SCHEDULED";
    const action = editable ? "publish" : "reconcile-published";
    const submit = async () => {
      setOperatorBusy(true);
      setOperatorError("");
      try {
        await onOperatorAction(action, firstPlacement);
      } catch (error) {
        setOperatorError(error instanceof Error ? error.message : t("dealCard.operator.error"));
      } finally {
        setOperatorBusy(false);
      }
    };
    return (
      <div className="flex flex-wrap items-center gap-2">
        {editable && onSharedPost && <Button onClick={onSharedPost}>{t("dealCard.operator.edit")}</Button>}
        <Button disabled={operatorBusy} onClick={() => void submit()}>
          {editable ? t("dealCard.operator.publish") : t("dealCard.operator.reconcile")}
        </Button>
        {operatorError && <p role="alert">{operatorError}</p>}
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3 lg:items-end">
        {formats.length ? (
          <div className="min-w-0">
            <span className="mb-1 block text-xs text-neutral-400">{t("dealCard.placement.format")}</span>
            <CustomSelect
              aria-label={t("dealCard.all.formatLabel")}
              value={commonSelectedFormat}
              onChange={(formatName) => { if (formatName) onApplyAll({ formatName }); }}
              disabled={saving}
              options={[
                { value: "", label: t("dealCard.all.format") },
                ...formats.map((format) => ({
                  value: format.name,
                  label: format.name,
                })),
              ]}
            />
          </div>
        ) : null}
        <label className="min-w-0 space-y-1">
          <span className="block text-xs text-neutral-400">{t("dealCard.all.date")}</span>
          <DateInput
            id={`ad-sale-date-for-all-${sale.id}`}
            aria-label={t("dealCard.all.date")}
            triggerLabel={t("dealCard.placement.pickDate", { label: t("dealCard.all.date") })}
            value={date}
            disabled={saving}
            onChange={(event) => onApplyAll({ date: event.target.value })}
            className="h-10 min-h-0 w-full"
          />
        </label>
        <label className="min-w-0 space-y-1">
          <span className="block text-xs text-neutral-400">{t("dealCard.all.time")}</span>
          <TimeInput
            aria-label={t("dealCard.all.time")}
            placeholder={t("dealCard.placement.timePlaceholder")}
            value={time}
            disabled={saving}
            onChange={(event) => onApplyAll({ time: event.target.value })}
            className="h-10 w-full"
          />
        </label>
        {canEditSharedPost ? (
          <Button className="w-full lg:w-auto" onClick={onSharedPost}>
            <span className="inline-flex items-center gap-2">
              <Pencil size={16} aria-hidden="true" />
              {t("dealCard.all.sharedPost")}
            </span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
