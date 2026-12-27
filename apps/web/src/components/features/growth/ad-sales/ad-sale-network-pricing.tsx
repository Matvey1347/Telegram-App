"use client";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";

import {
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { allocateTelegramAdSalesTotalPrice } from "@telegram-system/shared";
import { FormField } from "@/components/ui/primitives";
import { toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { isPricelessFormat } from "./ad-format-choice";
import type { SalePlacementDraft } from "./ad-sale-types";
import { useUiText } from "@/i18n/ui-text";

export type AdSalePriceAllocation = {
  mode: "PROPORTIONAL_BY_AUDIENCE";
  totalAmount: number;
};

export function useAdSaleNetworkPricing({
  open,
  placements,
  setPlacements,
  ownTotal = false,
}: {
  /** The window fills in the total itself; every placement, a single one too, takes its share of it. */
  ownTotal?: boolean;
  open: boolean;
  placements: SalePlacementDraft[];
  setPlacements: Dispatch<SetStateAction<SalePlacementDraft[]>>;
}) {
  const [mode, setMode] = useState<"total" | "per-placement">("total");
  const [typedTotal, setTypedTotal] = useState("");
  /** The total was typed or erased by hand. */
  const [totalEdited, setTotalEdited] = useState(false);
  // A placement without a list price is priced by hand, and so is every total it is part of.
  const recommendedTotal = useMemo(
    () =>
      placements.some((item) => toNumber(item.recommendedPrice) <= 0)
        ? 0
        : placements.reduce(
            (sum, item) => sum + toNumber(item.recommendedPrice),
            0,
          ),
    [placements],
  );
  const listTotal = recommendedTotal > 0 ? String(Number(recommendedTotal.toFixed(2))) : "";
  // Derived, never stored: the total of a format chosen before must not reach the allocation below.
  // A window with a total of its own stores it, because what was sent must not follow the list any more.
  const totalPrice =
    ownTotal ? typedTotal : placements.length === 1
      ? placements[0].agreedPriceManuallyEdited ? placements[0].agreedPrice : listTotal
      : totalEdited ? typedTotal : listTotal;

  useEffect(() => {
    if (!open) return;
    // Reset the form-owned pricing session whenever the parent modal opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode("total");
    setTypedTotal("");
    setTotalEdited(false);
  }, [open]);

  // The price of a single placement is forgotten with the format it was typed for.
  const typedPriceDropped = !ownTotal && totalEdited && placements.length === 1 && !placements[0].agreedPriceManuallyEdited;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (typedPriceDropped) setTotalEdited(false);
  }, [typedPriceDropped]);

  useEffect(() => {
    // A previous multi-placement allocation marks its shares as manually
    // edited. Once the user returns to one placement, that old share must not
    // survive a fresh catalog quote and be shown as the current channel price.
    if (
      ownTotal ||
      mode !== "total" ||
      totalEdited ||
      placements.length !== 1 ||
      recommendedTotal <= 0
    )
      return;
    const nextPrice = String(Number(recommendedTotal.toFixed(2)));
    setPlacements((current) => {
      const placement = current[0];
      if (!placement || (placement.agreedPrice === nextPrice && !placement.agreedPriceManuallyEdited)) {
        return current;
      }
      return [
        {
          ...placement,
          agreedPrice: nextPrice,
          agreedPriceManuallyEdited: false,
        },
      ];
    });
  }, [mode, ownTotal, placements.length, recommendedTotal, setPlacements, totalEdited]);

  useEffect(() => {
    const total = toNumber(totalPrice);
    // A single placement has no allocation to calculate. Updating it here
    // would mark the seed price as manually edited and prevent the async,
    // currency-converted quote from replacing it.
    if (mode !== "total" || total <= 0 || placements.length < (ownTotal ? 1 : 2)) return;
    // The window's own total is about to be cleared: a placement has no list price any more.
    if (ownTotal && !totalEdited && recommendedTotal <= 0) return;
    const priced = placements.filter((item) => toNumber(item.recommendedPrice) > 0);
    // Without a list price a placement weighs as much as an average one that has it.
    const averageWeight = priced.length
      ? priced.reduce((sum, item) => sum + toNumber(item.recommendedPrice), 0) / priced.length
      : 1;
    try {
      const shares = new Map(
        allocateTelegramAdSalesTotalPrice(
          total,
          placements.map((placement) => ({
            key: placement.key,
            // The quote already combines expected views with the channel/product
            // CPM (or its fixed-price equivalent), so it is the correct value
            // weight for a discounted network total.
            weight: toNumber(placement.recommendedPrice) || averageWeight,
          })),
        ).map((share) => [share.key, share.amount] as const),
      );
      setPlacements((current) => {
        let changed = false;
        const next = current.map((placement) => {
          const amount = shares.get(placement.key);
          if (amount == null || toNumber(placement.agreedPrice) === amount)
            return placement;
          changed = true;
          return {
            ...placement,
            agreedPrice: String(amount),
            // Shares of a list total still follow the list.
            agreedPriceManuallyEdited: ownTotal || totalEdited,
          };
        });
        return changed ? next : current;
      });
    } catch {
      // Validation is shown below and the server remains authoritative.
    }
  }, [mode, ownTotal, placements, recommendedTotal, setPlacements, totalEdited, totalPrice]);

  const allocatedTotal = placements.reduce(
    (sum, placement) => sum + toNumber(placement.agreedPrice),
    0,
  );
  const total = toNumber(totalPrice);
  const allocation =
    // The server splits by list prices alone, so a sale that mixes in a price typed by hand names every price itself.
    mode === "total" && total > 0 && (recommendedTotal > 0 || placements.every((item) => toNumber(item.recommendedPrice) <= 0))
      ? ({ mode: "PROPORTIONAL_BY_AUDIENCE", totalAmount: total } as const)
      : undefined;

  // A list price never stands for a placement that has none: its price, or the total, has to be typed.
  const priceMissing =
    (mode === "total" && total <= 0) ||
    placements.some((item) => isPricelessFormat(item.productId) && toNumber(item.agreedPrice) <= 0);

  const storeTotal = (value: string, edited: boolean) => {
    setTotalEdited(edited);
    setMode("total");
    setTypedTotal(value);
  };

  const writeTotal = (value: string, edited: boolean) => {
    storeTotal(value, edited);
    // For one channel, the total is the placement price. Previously this
    // field changed only the allocation target, leaving the actual placement
    // at its old quote; the mismatch correctly disabled Create sale but gave
    // the user no useful way to resolve it.
    if (placements.length !== 1) return;
    setPlacements((current) => {
      const placement = current[0];
      if (!placement || placement.agreedPrice === value) return current;
      return [
        {
          ...placement,
          agreedPrice: value,
          agreedPriceManuallyEdited: true,
        },
      ];
    });
  };

  return {
    mode,
    typed: totalEdited,
    priceMissing,
    totalPrice,
    recommendedTotal,
    allocatedTotal,
    allocation,
    setTotalPrice: (value: string) => writeTotal(value, true),
    /** The window's own total, not a typed one. */
    suggestTotal: (value: string) => writeTotal(value, false),
    /** Whether the total counts as typed by hand after that. Only the total: the placements restored with it already carry their prices, and `placements` here are still the ones they replace. */
    restoreTotal: (draft: { networkTotalPrice: string; priceTyped?: boolean; placements: SalePlacementDraft[] }) => {
      const store = (value: string, edited: boolean) => { storeTotal(value, edited); return edited; };
      if (ownTotal) return store(draft.networkTotalPrice, draft.priceTyped ?? true);
      // A total nobody typed is not restored: it follows the list prices again.
      const listed = draft.placements.reduce((sum, item) => sum + toNumber(item.recommendedPrice), 0);
      if (Math.round(toNumber(draft.networkTotalPrice) * 100) === Math.round(listed * 100)) return store("", false);
      // The price of a single placement is its own, see `typedPriceDropped`.
      return store(draft.networkTotalPrice, draft.placements.length !== 1 || Boolean(draft.placements[0].agreedPriceManuallyEdited));
    },
    setMode,
  };
}

export function AdSaleNetworkPricing({
  mode,
  totalPrice,
  recommendedTotal,
  allocatedTotal,
  currency,
  placementCount,
  quotesReady,
  onTotalPriceChange,
}: {
  mode: "total" | "per-placement";
  totalPrice: string;
  recommendedTotal: number;
  allocatedTotal: number;
  currency: string;
  placementCount: number;
  quotesReady: boolean;
  onTotalPriceChange: (value: string) => void;
}) {
  const tx = useUiText();
  return (
    <section className="min-w-0">
      <FormField label={tx("Sale total")} required>
          <CurrencyAmountInput
            currency={currency}
            aria-label={tx("Sale total")}
            value={mode === "per-placement" ? allocatedTotal.toFixed(2) : totalPrice}
            inputMode="decimal"
            disabled={!placementCount || !quotesReady}
            onChange={(event) => onTotalPriceChange(event.target.value)}
          />
        <p className="mt-1 text-xs text-neutral-500" aria-live="polite">
          {!placementCount
            ? tx("Select placements to set the sale total.")
            : quotesReady
              ? tx(placementCount === 1 ? "Recommended price for {count} placement: {total}" : "Recommended price for {count} placements: {total}", { count: placementCount, total: moneyLabel(recommendedTotal, currency) })
              : tx("Calculating recommended price…")}
        </p>
      </FormField>
    </section>
  );
}
