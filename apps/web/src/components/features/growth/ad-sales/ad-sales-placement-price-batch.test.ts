import type { ComponentProps } from "react";
import type { TelegramAdSale, TelegramAdSalePriceBatchOperation } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import type { SaleDetailsModal } from "./ad-sales-sale-details-modal";
import { priceOnlyPlacementBatch } from "./ad-sales-placement-edit-command";
import {
  assertFreshPriceBatchSale,
  assertPriceBatchProgress,
  assertPriceBatchReceipt,
} from "./ad-sales-placement-price-batch-result";

type Draft = Parameters<ComponentProps<typeof SaleDetailsModal>["onSave"]>[1];
const date = "2026-11-01T12:00:00.000Z";
const later = "2026-11-01T12:01:00.000Z";
function fixture(count: number) {
  const row = {
    id: "",
    scheduledAt: date,
    updatedAt: date,
    agreedPrice: "100",
    recommendedPrice: "100",
    minimumPrice: "50",
    currency: "UAH",
    timezone: "Europe/Warsaw",
    manualPriceReason: null,
  };
  const sale = {
    id: "sale",
    updatedAt: date,
    placements: Array.from({ length: count }, (_, i) => ({
      ...row,
      id: `placement-${i}`,
      telegramChannelId: `channel-${i}`,
    })),
  } as unknown as TelegramAdSale;
  const draft: Draft = {
    origin: "DIRECT",
    sellerMemberId: null,
    buyerContact: "",
    returnType: "UNSPECIFIED",
    returnComment: null,
    advertiserId: null,
    placements: sale.placements.map((p) => ({
      id: p.id,
      scheduledAt: p.scheduledAt,
      expectedUpdatedAt: p.updatedAt,
      agreedPrice: 150,
      recommendedPrice: 100,
      minimumPrice: 50,
      currency: "UAH",
      timezone: "Europe/Warsaw",
      manualPriceReason: null,
    })),
    payments: [],
  };
  return { sale, draft };
}
describe("bounded price batch manifest", () => {
  it("normalizes 100 changed placements but refuses 101 without legacy fallback", () => {
    const { sale, draft } = fixture(100);
    const candidate = priceOnlyPlacementBatch(sale, draft, false);
    expect(candidate!().placements).toHaveLength(100);
    expect(candidate!().placements[0]).toEqual({
      placementId: "placement-0",
      expectedUpdatedAt: date,
      agreedPrice: 150,
    });
    const over = fixture(101);
    expect(() => priceOnlyPlacementBatch(over.sale, over.draft, false)!()).toThrow(
      /100 changed placements/,
    );
  });
  it("rejects unsupported precision before creating an immutable manifest", () => {
    const { sale, draft } = fixture(2);
    for (const agreedPrice of [1e35, 1e-31]) {
      const outOfRange = {
        ...draft,
        placements: [{ ...draft.placements[0], agreedPrice }, draft.placements[1]],
      };
      expect(() => priceOnlyPlacementBatch(sale, outOfRange, false)!()).toThrow(
        /decimal precision/,
      );
    }
    const boundary = {
      ...draft,
      placements: [
        { ...draft.placements[0], agreedPrice: 1e34 },
        { ...draft.placements[1], agreedPrice: 1e-30 },
      ],
    };
    expect(
      priceOnlyPlacementBatch(sale, boundary, false)!().placements.map((item) => item.agreedPrice),
    ).toEqual([1e34, 1e-30]);
  });
  it("keeps single prices, schedule+price, product+price, and sale metadata outside the new path", () => {
    const { sale, draft } = fixture(2);
    expect(
      priceOnlyPlacementBatch(sale, { ...draft, placements: [draft.placements[0]] }, false),
    ).toBeNull();
    expect(priceOnlyPlacementBatch(sale, draft, true)).toBeNull();
    expect(
      priceOnlyPlacementBatch(
        sale,
        {
          ...draft,
          placements: [draft.placements[0], { ...draft.placements[1], scheduledAt: later }],
        },
        false,
      ),
    ).toBeNull();
    expect(
      priceOnlyPlacementBatch(
        sale,
        {
          ...draft,
          placements: [
            draft.placements[0],
            { ...draft.placements[1], telegramAdProductId: "next" },
          ],
        },
        false,
      ),
    ).toBeNull();
    const stale = {
      ...draft,
      placements: [draft.placements[0], { ...draft.placements[1], expectedUpdatedAt: later }],
    };
    expect(() => priceOnlyPlacementBatch(sale, stale, false)!()).toThrow(/Reload/);
  });
});
describe("exact durable receipt", () => {
  const { sale, draft } = fixture(2);
  const command = {
    clientCommandId: crypto.randomUUID(),
    ...priceOnlyPlacementBatch(sale, draft, false)!(),
  };
  const receipt: TelegramAdSalePriceBatchOperation = {
    id: "receipt",
    saleId: sale.id,
    clientCommandId: command.clientCommandId,
    status: "PARTIAL",
    expectedSaleUpdatedAt: date,
    currentSaleUpdatedAt: later,
    createdAt: date,
    total: 2,
    completed: 2,
    canCancel: false,
    items: command.placements.map((p, i) => ({
      ...p,
      channelId: `channel-${i}`,
      agreedPrice: String(p.agreedPrice),
      status: i ? "FAILED" : "SUCCESS",
      resultUpdatedAt: i ? null : later,
      errorCode: i ? "STALE_REVISION" : null,
    })),
  };
  it("rejects mismatch or regression even with the right command UUID", () => {
    expect(() => assertPriceBatchReceipt(receipt, sale.id, command)).not.toThrow();
    expect(() => assertPriceBatchReceipt({ ...receipt, completed: 1 }, sale.id, command)).toThrow();
    expect(() =>
      assertPriceBatchReceipt(
        { ...receipt, items: [{ ...receipt.items[0], agreedPrice: "180" }, receipt.items[1]] },
        sale.id,
        command,
      ),
    ).toThrow();
    expect(() =>
      assertPriceBatchProgress(receipt, {
        ...receipt,
        items: [receipt.items[0], { ...receipt.items[1], status: "SUCCESS" }],
      }),
    ).toThrow();
  });
  it("requires fresh authoritative successful row revision and actual price before acknowledgement", () => {
    expect(() => assertFreshPriceBatchSale(sale, receipt)).toThrow();
    const fresh = {
      ...sale,
      updatedAt: later,
      placements: [
        { ...sale.placements[0], updatedAt: later, agreedPrice: "150" },
        sale.placements[1],
      ],
    };
    expect(() => assertFreshPriceBatchSale(fresh, receipt)).not.toThrow();
    expect(() =>
      assertFreshPriceBatchSale(
        {
          ...fresh,
          placements: [{ ...fresh.placements[0], agreedPrice: "100" }, fresh.placements[1]],
        },
        receipt,
      ),
    ).toThrow();
  });
});
