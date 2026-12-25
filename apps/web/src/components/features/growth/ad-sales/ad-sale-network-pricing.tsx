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
import type { SalePlacementDraft } from "./ad-sale-types";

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
  const [totalPrice, setTotalPrice] = useState("");
  const [totalEdited, setTotalEdited] = useState(false);
  /** The total was typed by hand; unlike `totalEdited`, a restored draft and a window's own total do not set it. */
  const [typed, setTyped] = useState(false);
  const recommendedTotal = useMemo(
    () =>
      placements.reduce(
        (sum, item) => sum + toNumber(item.recommendedPrice),
        0,
      ),
    [placements],
  );

  useEffect(() => {
    if (!open) return;
    // Reset the form-owned pricing session whenever the parent modal opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode("total");
    setTotalPrice("");
    setTotalEdited(false);
    setTyped(false);
  }, [open]);

  useEffect(() => {
    if (
      ownTotal ||
      mode !== "total" ||
      recommendedTotal <= 0 ||
      (totalEdited && placements.length > 1)
    )
      return;
    // Keep the untouched total synchronized with asynchronously loaded quotes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTotalPrice(String(Number(recommendedTotal.toFixed(2))));
  }, [mode, ownTotal, placements.length, recommendedTotal, totalEdited]);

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
    try {
      const shares = new Map(
        allocateTelegramAdSalesTotalPrice(
          total,
          placements.map((placement) => ({
            key: placement.key,
            // The quote already combines expected views with the channel/product
            // CPM (or its fixed-price equivalent), so it is the correct value
            // weight for a discounted network total.
            weight: toNumber(placement.recommendedPrice),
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
            agreedPriceManuallyEdited: true,
          };
        });
        return changed ? next : current;
      });
    } catch {
      // Validation is shown below and the server remains authoritative.
    }
  }, [mode, ownTotal, placements, setPlacements, totalPrice]);

  const allocatedTotal = placements.reduce(
    (sum, placement) => sum + toNumber(placement.agreedPrice),
    0,
  );
  const total = toNumber(totalPrice);
  const allocation =
    mode === "total" && total > 0
      ? ({ mode: "PROPORTIONAL_BY_AUDIENCE", totalAmount: total } as const)
      : undefined;

  const writeTotal = (value: string) => {
    setTotalEdited(true);
    setMode("total");
    setTotalPrice(value);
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
    typed,
    setTyped,
    totalPrice,
    recommendedTotal,
    allocatedTotal,
    allocation,
    setTotalPrice: (value: string) => {
      setTyped(true);
      writeTotal(value);
    },
    /** The window's own total, not a typed one. */
    suggestTotal: writeTotal,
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
  return (
    <section className="min-w-0">
      <FormField label="Sale total" required>
          <CurrencyAmountInput
            currency={currency}
            aria-label="Sale total"
            value={mode === "per-placement" ? allocatedTotal.toFixed(2) : totalPrice}
            inputMode="decimal"
            disabled={!placementCount || !quotesReady}
            onChange={(event) => onTotalPriceChange(event.target.value)}
          />
        <p className="mt-1 text-xs text-neutral-500" aria-live="polite">
          {!placementCount
            ? "Select placements to set the sale total."
            : quotesReady
              ? `Recommended price for ${placementCount} placement${placementCount === 1 ? "" : "s"}: ${moneyLabel(recommendedTotal, currency)}`
              : "Calculating recommended price…"}
        </p>
      </FormField>
    </section>
  );
}
