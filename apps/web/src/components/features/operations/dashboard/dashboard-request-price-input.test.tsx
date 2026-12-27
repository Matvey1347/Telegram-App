import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DashboardRequestPriceInput } from "./dashboard-request-price-input";

describe("DashboardRequestPriceInput", () => {
  it("shows the saved price currency in the field and saves the amount with it", async () => {
    const save = vi.fn(async (price) => price);
    render(
      <DashboardRequestPriceInput
        price={{ amount: 5, currency: "UAH" }}
        currency="USD"
        enabled
        save={save}
      />,
    );

    const input = screen.getByRole("textbox");
    expect(input.nextElementSibling?.textContent).toBe("грн");

    await userEvent.clear(input);
    await userEvent.type(input, "7,5");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(save).toHaveBeenCalledWith({ amount: 7.5, currency: "UAH" });
  });
});
