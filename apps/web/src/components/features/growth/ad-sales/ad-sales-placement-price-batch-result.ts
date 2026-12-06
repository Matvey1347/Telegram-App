import type {
  TelegramAdSale,
  TelegramAdSalePriceBatchOperation,
  TelegramAdSalePriceBatchRequest,
} from "@telegram-system/shared";

const millis = (v: string | null | undefined) => (v ? Date.parse(v) : NaN);
const validInstant = (v: string | null | undefined) =>
  Number.isFinite(millis(v));
const sameInstant = (first: string, second: string) =>
  validInstant(first) && millis(first) === millis(second);
export function priceBatchIsActive(
  receipt: TelegramAdSalePriceBatchOperation | undefined,
) {
  return receipt?.status === "PENDING" || receipt?.status === "RUNNING";
}
export function priceBatchIsTerminal(
  receipt: TelegramAdSalePriceBatchOperation,
) {
  return ["SUCCESS", "PARTIAL", "FAILED", "CANCELLED"].includes(receipt.status);
}
export function assertPriceBatchReceipt(
  receipt: TelegramAdSalePriceBatchOperation,
  saleId: string,
  command: TelegramAdSalePriceBatchRequest,
) {
  const expected = new Map(
    command.placements.map((item) => [item.placementId, item]),
  );
  if (
    !receipt?.id ||
    receipt.saleId !== saleId ||
    receipt.clientCommandId !== command.clientCommandId ||
    !sameInstant(
      receipt.expectedSaleUpdatedAt,
      command.expectedSaleUpdatedAt,
    ) ||
    !validInstant(receipt.currentSaleUpdatedAt) ||
    millis(receipt.currentSaleUpdatedAt) <
      millis(command.expectedSaleUpdatedAt) ||
    !validInstant(receipt.createdAt) ||
    !Array.isArray(receipt.items) ||
    receipt.items.length !== expected.size ||
    receipt.total !== expected.size ||
    new Set(receipt.items.map((item) => item.placementId)).size !==
      expected.size ||
    !(priceBatchIsActive(receipt) || priceBatchIsTerminal(receipt)) ||
    typeof receipt.canCancel !== "boolean"
  )
    throw new Error("The operation receipt did not match the price batch.");
  let pending = 0,
    success = 0,
    failed = 0,
    cancelled = 0;
  for (const item of receipt.items) {
    const manifest = expected.get(item.placementId);
    if (
      !manifest ||
      !item.channelId ||
      !sameInstant(item.expectedUpdatedAt, manifest.expectedUpdatedAt) ||
      typeof item.agreedPrice !== "string" ||
      !item.agreedPrice.trim() ||
      Number(item.agreedPrice) !== manifest.agreedPrice ||
      (item.errorCode !== null && typeof item.errorCode !== "string")
    )
      throw new Error(
        "The operation item did not match the submitted price manifest.",
      );
    if (item.status === "SUCCESS") {
      if (
        !validInstant(item.resultUpdatedAt) ||
        millis(item.resultUpdatedAt) < millis(item.expectedUpdatedAt)
      )
        throw new Error("The accepted price version is unavailable.");
      success++;
    } else if (item.status === "FAILED") failed++;
    else if (item.status === "CANCELLED") cancelled++;
    else if (item.status === "PENDING" || item.status === "RUNNING") pending++;
    else throw new Error("Unknown price batch item state.");
  }
  if (
    receipt.completed !== success + failed + cancelled ||
    receipt.canCancel !== pending > 0 ||
    priceBatchIsActive(receipt) !== pending > 0 ||
    (receipt.status === "SUCCESS" && success !== receipt.total) ||
    (receipt.status === "PARTIAL" &&
      (success === 0 || success === receipt.total)) ||
    (receipt.status === "FAILED" && (success !== 0 || failed === 0)) ||
    (receipt.status === "CANCELLED" && cancelled !== receipt.total)
  )
    throw new Error(
      "The operation progress does not match the saved item results.",
    );
}

export function assertPriceBatchProgress(
  previous: TelegramAdSalePriceBatchOperation | undefined,
  next: TelegramAdSalePriceBatchOperation,
) {
  if (!previous) return;
  if (
    previous.id !== next.id ||
    previous.completed > next.completed ||
    millis(previous.currentSaleUpdatedAt) > millis(next.currentSaleUpdatedAt) ||
    (priceBatchIsTerminal(previous) && previous.status !== next.status)
  )
    throw new Error("Price batch progress regressed.");
  const latest = new Map(next.items.map((item) => [item.placementId, item]));
  for (const item of previous.items) {
    const current = latest.get(item.placementId);
    if (!current || current.channelId !== item.channelId)
      throw new Error("Price batch item identity changed.");
    if (
      item.status !== "PENDING" &&
      item.status !== "RUNNING" &&
      (current.status !== item.status ||
        current.resultUpdatedAt !== item.resultUpdatedAt ||
        current.errorCode !== item.errorCode)
    )
      throw new Error("A previously completed price batch item changed.");
  }
}

/** A 404 alone is never proof that new editing or a new command is safe. */
export function priceBatchBaseline(
  sale: TelegramAdSale,
  command: TelegramAdSalePriceBatchRequest,
): "same" | "newer" | "unknown" {
  const rows = new Map(sale.placements.map((p) => [p.id, p]));
  const saleVersion = millis(sale.updatedAt),
    expected = millis(command.expectedSaleUpdatedAt);
  if (!Number.isFinite(saleVersion) || saleVersion < expected) return "unknown";
  let newer = saleVersion > expected;
  for (const item of command.placements) {
    const live = rows.get(item.placementId);
    if (
      !live ||
      !validInstant(live.updatedAt) ||
      millis(live.updatedAt) < millis(item.expectedUpdatedAt)
    )
      return "unknown";
    newer ||= millis(live.updatedAt) > millis(item.expectedUpdatedAt);
  }
  return newer ? "newer" : "same";
}
export function assertFreshPriceBatchSale(
  sale: TelegramAdSale,
  receipt: TelegramAdSalePriceBatchOperation,
) {
  if (
    !validInstant(sale.updatedAt) ||
    millis(sale.updatedAt) < millis(receipt.currentSaleUpdatedAt)
  )
    throw new Error("The latest deal version could not be loaded.");
  const rows = new Map(sale.placements.map((item) => [item.id, item]));
  for (const item of receipt.items) {
    if (item.status !== "SUCCESS") continue;
    const live = rows.get(item.placementId);
    const version = millis(live?.updatedAt),
      result = millis(item.resultUpdatedAt);
    if (
      !live ||
      live.telegramChannelId !== item.channelId ||
      !Number.isFinite(version) ||
      version < result ||
      (version === result &&
        Number(live.agreedPrice) !== Number(item.agreedPrice))
    )
      throw new Error(
        "A successfully edited placement's latest version is unavailable.",
      );
  }
}
