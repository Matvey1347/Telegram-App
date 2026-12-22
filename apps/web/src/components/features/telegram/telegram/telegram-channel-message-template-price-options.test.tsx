import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelMessageTemplatePriceOptions } from "./telegram-channel-message-template-price-options";

vi.mock("./telegram-text-editor", () => ({
  TelegramTextEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Package offer text editor"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

describe("TelegramChannelMessageTemplatePriceOptions", () => {
  it("starts with every format selected and exposes rounding choices", async () => {
    const user = userEvent.setup();
    const onExcludedProductNamesChange = vi.fn();
    const onPriceRoundingChange = vi.fn();
    const onPriceModeChange = vi.fn();
    const onProductNameOverridesChange = vi.fn();
    const onBundleOfferEnabledChange = vi.fn();
    const onBundleDiscountPercentChange = vi.fn();
    const onBundleBasePriceOverridesChange = vi.fn();
    const onBundleOfferTemplateChange = vi.fn();
    render(
      <TelegramChannelMessageTemplatePriceOptions
        productNames={["1/24", "3/72"]}
        excludedProductNames={[]}
        priceRounding="NONE"
        priceMode="PUBLIC"
        productNameOverrides={{ "No auto-delete": "Без видалення" }}
        bundleOfferEnabled={false}
        bundleDiscountPercent={10}
        bundleBasePriceOverrides={{}}
        bundleOfferTemplate="{{bundle_rows}}"
        onExcludedProductNamesChange={onExcludedProductNamesChange}
        onPriceRoundingChange={onPriceRoundingChange}
        onPriceModeChange={onPriceModeChange}
        onProductNameOverridesChange={onProductNameOverridesChange}
        onBundleOfferEnabledChange={onBundleOfferEnabledChange}
        onBundleDiscountPercentChange={onBundleDiscountPercentChange}
        onBundleBasePriceOverridesChange={onBundleBasePriceOverridesChange}
        onBundleOfferTemplateChange={onBundleOfferTemplateChange}
      />,
    );

    expect(screen.getByRole("checkbox", { name: "1/24" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "3/72" })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: "3/72" }));
    expect(onExcludedProductNamesChange).toHaveBeenCalledWith(["3/72"]);

    fireEvent.change(screen.getByLabelText("Display name for 1/24"), {
      target: { value: "Добу" },
    });
    expect(onProductNameOverridesChange).toHaveBeenCalledWith({
      "1/24": "Добу",
      "No auto-delete": "Без видалення",
    });

    await user.click(screen.getByRole("tab", { name: "Offer settings" }));

    await user.click(screen.getByRole("button", { name: "Exact prices" }));
    await user.click(
      screen.getByRole("button", { name: "Round to nearest 10" }),
    );
    expect(onPriceRoundingChange).toHaveBeenCalledWith("NEAREST_10");

    await user.click(
      screen.getByRole("button", { name: "Sales / public CPM" }),
    );
    await user.click(screen.getByRole("button", { name: "Internal CPM" }));
    expect(onPriceModeChange).toHaveBeenCalledWith("INTERNAL_CPM");

    await user.click(
      screen.getByRole("checkbox", { name: "Add package offer" }),
    );
    expect(onBundleOfferEnabledChange).toHaveBeenCalledWith(true);

    fireEvent.change(screen.getByLabelText("Package offer text editor"), {
      target: { value: "💰 {{price}}" },
    });
    expect(onBundleOfferTemplateChange).toHaveBeenCalledWith("💰 {{price}}");
  });
  it("keeps the discount integer-clamped and shows the currency on package totals", async () => {
    const user = userEvent.setup();
    const onDiscount = vi.fn();
    const onTotals = vi.fn();
    render(
      <TelegramChannelMessageTemplatePriceOptions
        productNames={["1/24"]}
        excludedProductNames={[]}
        priceRounding="NONE"
        priceMode="PUBLIC"
        productNameOverrides={{}}
        bundleOfferEnabled
        bundleDiscountPercent={10}
        bundleBasePriceOverrides={{}}
        bundleOfferTemplate="{{bundle_rows}}"
        currency="USD"
        onExcludedProductNamesChange={vi.fn()}
        onPriceRoundingChange={vi.fn()}
        onPriceModeChange={vi.fn()}
        onProductNameOverridesChange={vi.fn()}
        onBundleOfferEnabledChange={vi.fn()}
        onBundleDiscountPercentChange={onDiscount}
        onBundleBasePriceOverridesChange={onTotals}
        onBundleOfferTemplateChange={vi.fn()}
      />,
    );
    expect(screen.getByText("USD")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Package total for 1/24"), {
      target: { value: "12,5" },
    });
    expect(onTotals).toHaveBeenCalledWith({ "1/24": "12.5" });
    await user.click(screen.getByRole("tab", { name: "Offer settings" }));
    const discount = screen.getByLabelText("Package discount, %");
    expect(discount).not.toHaveAttribute("type", "number");
    fireEvent.change(discount, { target: { value: "250" } });
    expect(onDiscount).toHaveBeenCalledWith(100);
  });
});
