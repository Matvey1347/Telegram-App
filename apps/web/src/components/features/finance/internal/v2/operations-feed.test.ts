import { describe, expect, it } from "vitest";
import { mergeOperations } from "./operations-feed";

const item = (id: string, date: string) => ({ id, date }) as never;

describe("mergeOperations", () => {
  it("orders transactions and transfers by date, newest first", () => {
    const list = mergeOperations(
      { items: [item("t2", "2026-01-03"), item("t1", "2026-01-01")], more: false },
      { items: [item("x1", "2026-01-02")], more: false },
    );
    expect(list.map((o) => `${o.kind}:${o.item.id}`)).toEqual(["transaction:t2", "transfer:x1", "transaction:t1"]);
  });

  it("holds back rows older than what a longer list has loaded, so none appears out of order later", () => {
    const list = mergeOperations(
      { items: [item("t2", "2026-01-05"), item("t1", "2026-01-04")], more: true },
      { items: [item("x2", "2026-01-06"), item("x1", "2026-01-01")], more: false },
    );
    expect(list.map((o) => o.item.id)).toEqual(["x2", "t2", "t1"]);
  });

  it("works with one list only", () => {
    expect(mergeOperations(undefined, { items: [item("x1", "2026-01-02")], more: true })).toHaveLength(1);
  });
});
