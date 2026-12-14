import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FinanceReminders } from "./finance-reminders";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";

vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: {
    reminders: vi.fn().mockResolvedValue([]),
    createReminder: vi.fn().mockRejectedValue(new Error("test response")),
  },
}));

it("validates the expected amount and keeps a zero-minute offset", async () => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <FinanceReminders botId="bot" locale="en" currency="USD" timezone="UTC" />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getAllByRole("textbox")[0]!, {
    target: { value: "Rent" },
  });
  const amount = view.container.querySelector('input[inputmode="decimal"]')!;
  const offset = screen.getAllByRole("spinbutton")[1]!;
  fireEvent.change(offset, { target: { value: "0" } });
  const submit = screen.getByRole("button", { name: "Add reminder" });
  for (const value of ["12.", "1e3"]) {
    fireEvent.change(amount, { target: { value } });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(consumerFinanceApi.createReminder).not.toHaveBeenCalled();
    expect(screen.getByText(/enter a positive amount/i)).toBeVisible();
  }
  fireEvent.change(amount, { target: { value: "12,5" } });
  fireEvent.click(submit);
  await waitFor(() =>
    expect(consumerFinanceApi.createReminder).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({ amount: "12.5", reminderOffsetMinutes: 0 }),
    ),
  );
});
