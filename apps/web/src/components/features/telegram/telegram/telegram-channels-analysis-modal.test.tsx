import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import { AdAnalysisModal } from "./telegram-channels-analysis-modal";

vi.mock("@/providers/finance-display-provider", async (original) => ({
  ...(await original<object>()),
  useFinanceValuationCurrency: () => "UAH",
}));

vi.mock("@/components/features/workspace/member-select", () => ({
  MemberSelect: () => null,
}));

function open(price?: number) {
  const onSubmit = vi.fn();
  renderWithI18n(
    <AdAnalysisModal
      open
      analysis={price == null ? undefined : ({ price, currency: "USD", status: "APPROVED" } as never)}
      currencies={["USD"]}
      isSubmitting={false}
      onClose={() => undefined}
      onSubmit={onSubmit}
    />,
  );
  const field = document.querySelector<HTMLInputElement>('input[name="price"]')!;
  const save = () => fireEvent.click(screen.getByRole("button", { name: /save analysis/i }));
  const type = (value: string) => fireEvent.change(field, { target: { value } });
  return { onSubmit, field, save, type };
}

describe("AdAnalysisModal price", () => {
  it("starts a new price in the display currency, in one field", async () => {
    const { onSubmit, save, type } = open();
    expect(screen.getByRole("button", { name: "Currency: грн" })).toHaveTextContent("грн");
    expect(screen.queryByText("Currency")).toBeNull();
    type("1500");
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ price: 1500, currency: "UAH" });
  });

  it("keeps the currency of a saved price", async () => {
    const { onSubmit, save } = open(30);
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].currency).toBe("USD");
  });

  it.each(["abc", "-5", "1.5.5", ".", "1e5"])("does not submit %s and explains why", async (value) => {
    const { onSubmit, save, type } = open(30);
    type(value);
    save();
    expect(await screen.findByText("Enter a number of 0 or more, for example 1500.50")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ["1 500", 1500],
    ["12,5", 12.5],
    ["0", 0],
    ["", undefined],
  ])("submits %j as %s", async (value, price) => {
    const { onSubmit, save, type } = open(30);
    type(value);
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].price).toBe(price);
  });

  it("keeps the saved price when it is not edited", async () => {
    const { onSubmit, field, save } = open(30);
    expect(field).toHaveValue("30");
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].price).toBe(30);
  });

  it("leaves an empty new analysis without a price", async () => {
    const { onSubmit, save } = open();
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].price).toBeUndefined();
  });
});
