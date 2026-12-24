import { expect, it } from "vitest";
import { mapOperationToastItems, type OperationEntry } from "@/providers/operation-toast-items";

const entry = (id: string, createdAt: number, extra: Partial<OperationEntry> = {}): OperationEntry => ({
  id,
  message: id,
  tone: "info",
  createdAt,
  ...extra,
});

it("orders entries by creation time without mutating the input", () => {
  const entries = [entry("b", 2), entry("a", 1)];
  expect(mapOperationToastItems(entries).map((item) => item.id)).toEqual(["a", "b"]);
  expect(entries.map((item) => item.id)).toEqual(["b", "a"]);
});

it("keeps progress, cancelable and details and drops createdAt", () => {
  const [item] = mapOperationToastItems([
    entry("x", 1, { progress: { current: 1, total: 3 }, cancelable: true, details: "d", title: "T" }),
  ]);
  expect(item).toMatchObject({ id: "x", title: "T", progress: { current: 1, total: 3 }, cancelable: true, details: "d" });
  expect(item).not.toHaveProperty("createdAt");
});
