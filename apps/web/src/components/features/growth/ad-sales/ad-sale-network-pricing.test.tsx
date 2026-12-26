import { useState } from "react";
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useAdSaleNetworkPricing } from "./ad-sale-network-pricing";
import type { SalePlacementDraft } from "./ad-sale-types";

const place = (key: string) => ({ key, channelId: key, productId: "p", recommendedPrice: "100", agreedPrice: "100", agreedPriceManuallyEdited: false }) as SalePlacementDraft;

it("the classic window does not carry the total typed in one draft into the next one (#9895)", () => {
  const { result } = renderHook(() => {
    const [placements, setPlacements] = useState([place("a"), place("b")]);
    return { pricing: useAdSaleNetworkPricing({ open: true, placements, setPlacements }), setPlacements };
  });
  act(() => result.current.pricing.setTotalPrice("150"));
  expect(result.current.pricing).toMatchObject({ totalPrice: "150", typed: true });
  const next = [place("c"), place("d")];
  let typed: boolean | undefined;
  act(() => { typed = result.current.pricing.restoreTotal({ networkTotalPrice: "200", placements: next }); result.current.setPlacements(next); });
  expect(typed).toBe(false);
  expect(result.current.pricing).toMatchObject({ totalPrice: "200", typed: false });
});
