// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { useRememberedLeadPrice } from "./deal-pricing";

type Reply = { unitPrice: string | null };
const deferred = () => {
  let resolve!: (value: Reply) => void;
  const promise = new Promise<Reply>((r) => { resolve = r; });
  return { promise, resolve };
};

function setup(initial: { advertiserId: string | null; kind?: "PLACEMENT" | "LEADS"; price?: string }, load: (id: string, currency: string) => Promise<Reply>) {
  return renderHook(
    (props: { advertiserId: string | null; currency: string }) => {
      const [draft, setDraft] = useState({ kind: initial.kind ?? ("LEADS" as const), price: initial.price ?? "", count: "" });
      useRememberedLeadPrice({ draft, setDraft, advertiserId: props.advertiserId, currency: props.currency, load });
      return { draft, setDraft };
    },
    { initialProps: { advertiserId: initial.advertiserId, currency: "UAH" } },
  );
}

describe("useRememberedLeadPrice", () => {
  it("drops the late reply of a client that is no longer selected", async () => {
    const first = deferred();
    const load = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue({ unitPrice: "7" });
    const view = setup({ advertiserId: "a" }, load);
    view.rerender({ advertiserId: "b", currency: "UAH" });
    await waitFor(() => expect(view.result.current.draft.price).toBe("7"));
    await act(async () => { first.resolve({ unitPrice: "99" }); await first.promise; });
    expect(view.result.current.draft.price).toBe("7");
    expect(load.mock.calls.map((c) => c[0])).toEqual(["a", "b"]);
  });

  it("loads the new client's price after the client changes, replacing only an auto-filled price", async () => {
    const load = vi.fn(async (id: string) => ({ unitPrice: id === "a" ? "3" : "5" }));
    const view = setup({ advertiserId: "a" }, load);
    await waitFor(() => expect(view.result.current.draft.price).toBe("3"));
    view.rerender({ advertiserId: "b", currency: "UAH" });
    await waitFor(() => expect(view.result.current.draft.price).toBe("5"));
  });

  it("never replaces a typed price and asks nothing for a placement deal or no client", async () => {
    const load = vi.fn(async () => ({ unitPrice: "3" }));
    const typed = setup({ advertiserId: "a", price: "9" }, load);
    typed.rerender({ advertiserId: "b", currency: "UAH" });
    await Promise.resolve();
    expect(typed.result.current.draft.price).toBe("9");
    expect(load).not.toHaveBeenCalled();
    setup({ advertiserId: "a", kind: "PLACEMENT" }, load);
    setup({ advertiserId: null }, load);
    expect(load).not.toHaveBeenCalled();
  });

  it("does not overwrite what the user typed while the reply was on its way", async () => {
    const reply = deferred();
    const view = setup({ advertiserId: "a" }, () => reply.promise);
    act(() => view.result.current.setDraft((d) => ({ ...d, price: "11" })));
    await act(async () => { reply.resolve({ unitPrice: "3" }); await reply.promise; });
    expect(view.result.current.draft.price).toBe("11");
  });
});
