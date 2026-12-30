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
        productNames={["1/24", "1/72"]}
        productCurrencies={{ "1/24": "UAH" }}
        excludedProductNames={[]}
        priceRounding="NONE"
        priceMode="PUBLIC"
        productNameOverrides={{ "No auto-delete": "Без видалення" }}
        bundleOfferEnabled={true}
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
    expect(screen.getByRole("checkbox", { name: "1/72" })).toBeChecked();
    expect(screen.getByText("грн")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Package total for 1/24"), {
      target: { value: "495.50" },
    });
    expect(onBundleBasePriceOverridesChange).toHaveBeenCalledWith({
      "1/24": "495.50",
    });
    await user.click(screen.getByRole("checkbox", { name: "1/72" }));
    expect(onExcludedProductNamesChange).toHaveBeenCalledWith(["1/72"]);

    fireEvent.change(screen.getByLabelText("Display name for 1/24"), {
      target: { value: "Добу" },
    });
    expect(onProductNameOverridesChange).toHaveBeenCalledWith({
      "1/24": "Добу",
      "No auto-delete": "Без видалення",
    });

    await user.click(screen.getByRole("tab", { name: "Offer settings" }));

    await user.click(screen.getByRole("button", { name: "Price rounding: Exact prices" }));
    await user.click(
      screen.getByRole("button", { name: "Round to nearest 10" }),
    );
    expect(onPriceRoundingChange).toHaveBeenCalledWith("NEAREST_10");

    await user.click(
      screen.getByRole("button", { name: "Price calculation: Sales / public CPM" }),
    );
    await user.click(screen.getByRole("button", { name: "Internal CPM" }));
    expect(onPriceModeChange).toHaveBeenCalledWith("INTERNAL_CPM");

    await user.click(
      screen.getByRole("checkbox", { name: "Add package offer" }),
    );
    expect(onBundleOfferEnabledChange).toHaveBeenCalledWith(false);

    fireEvent.change(screen.getByLabelText("Package discount, %"), {
      target: { value: "150" },
    });
    expect(onBundleDiscountPercentChange).toHaveBeenCalledWith(100);

    fireEvent.change(screen.getByLabelText("Package offer text editor"), {
      target: { value: "💰 {{price}}" },
    });
    expect(onBundleOfferTemplateChange).toHaveBeenCalledWith("💰 {{price}}");
  });
});
