// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AdSaleLeadFields, type AdSaleLeadPricing } from "./ad-sale-lead-fields";

const prices: Record<string, string | null> = { regular: "3", other: "5", fresh: null };

function Harness({ leads = true, load }: { leads?: boolean; load?: (id: string, currency: string) => Promise<{ unitPrice: string | null }> }) {
  const [client, setClient] = useState<string | null>("regular");
  const [pricing, setPricing] = useState<AdSaleLeadPricing>({ price: "", count: "" });
  return (
    <>
      {["regular", "other", "fresh"].map((id) => (
        <button key={id} onClick={() => setClient(id)}>pick {id}</button>
      ))}
      <button onClick={() => setClient(null)}>pick none</button>
      <AdSaleLeadFields leads={leads} pricing={pricing} setPricing={setPricing} advertiserId={client}
        currency="USD" load={load} disabled={false} />
    </>
  );
}

const price = () => (screen.getByLabelText("Price per lead") as HTMLInputElement).value;

describe("AdSaleLeadFields", () => {
  it("prefills an existing client's last price and leaves a new client's price empty", async () => {
    const load = vi.fn(async (id: string) => ({ unitPrice: prices[id] ?? null }));
    render(<Harness load={load} />);
    await waitFor(() => expect(price()).toBe("3"));
    fireEvent.click(screen.getByText("pick fresh"));
    await waitFor(() => expect(price()).toBe(""));
  });

  it("recalculates the prefill when the client changes", async () => {
    const load = vi.fn(async (id: string) => ({ unitPrice: prices[id] ?? null }));
    render(<Harness load={load} />);
    await waitFor(() => expect(price()).toBe("3"));
    fireEvent.click(screen.getByText("pick other"));
    await waitFor(() => expect(price()).toBe("5"));
    expect(load.mock.calls.map((call) => call[0])).toEqual(["regular", "other"]);
  });

  it("never overwrites a price typed by hand when the client changes", async () => {
    const load = vi.fn(async (id: string) => ({ unitPrice: prices[id] ?? null }));
    render(<Harness load={load} />);
    await waitFor(() => expect(price()).toBe("3"));
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "9" } });
    fireEvent.click(screen.getByText("pick other"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(price()).toBe("9");
  });

  it("shows nothing and asks nothing outside leads mode or without a client", async () => {
    const load = vi.fn(async () => ({ unitPrice: "3" }));
    const { unmount } = render(<Harness leads={false} load={load} />);
    expect(screen.queryByLabelText("Price per lead")).toBeNull();
    unmount();
    render(<Harness load={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("pick none"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
