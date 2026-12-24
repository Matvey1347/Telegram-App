import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  TelegramAccountChannelImportItem,
  TelegramChannel,
  TelegramChannelBatchImportResult,
  TelegramChannelImportPayload,
} from "./telegram-channels";

describe("telegram channel import types (public exports via telegram-channels)", () => {
  it("keeps every import payload field optional, with nullable dates", () => {
    const empty: TelegramChannelImportPayload = {};
    const full: TelegramChannelImportPayload = {
      input: "https://t.me/example",
      username: "example",
      telegramAccountId: "account",
      acquisitionType: "PURCHASED",
      postsSyncFrom: null,
      inviteLinksSyncFrom: "2026-01-01",
      purchaseTransactionId: null,
    };
    expect(Object.keys(empty)).toHaveLength(0);
    expect(Object.keys(full)).toHaveLength(7);
    expectTypeOf<TelegramChannelImportPayload["acquisitionType"]>().toEqualTypeOf<
      "CREATED" | "PURCHASED" | undefined
    >();
  });

  it("keeps the batch result as imported channels plus per-input failures", () => {
    const result: TelegramChannelBatchImportResult = {
      channels: [],
      failures: [{ input: "@missing", error: "not found" }],
    };
    expect(result.failures[0]?.input).toBe("@missing");
    expectTypeOf<TelegramChannelBatchImportResult["channels"]>().toEqualTypeOf<
      TelegramChannel[]
    >();
  });

  it("requires only the Telegram channel id for account imports", () => {
    const item: TelegramAccountChannelImportItem = { telegramChannelId: "-1001" };
    expect(item.telegramChannelId).toBe("-1001");
    expectTypeOf<TelegramAccountChannelImportItem["postsSyncFrom"]>().toEqualTypeOf<
      string | null | undefined
    >();
  });
});
