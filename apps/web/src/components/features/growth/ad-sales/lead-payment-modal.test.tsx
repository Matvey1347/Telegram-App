import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { telegramAdSalesApi } from "@/lib/api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { LeadPaymentModal } from "./lead-payment-modal";

afterEach(() => { vi.restoreAllMocks(); });

it("submits counts for the selected lead deals and prices them in account currency", async () => {
  const close = vi.fn();
  const list = vi.spyOn(telegramAdSalesApi, "listSalesPage").mockImplementation(async params => {
    const page = params?.page ?? 1;
    return {
      items: (page === 1 ? ["Alice", "Cara"] : ["Bob"]).map(id => ({
        id, advertiserName: id, settlementCurrency: "PLN", dealKind: "LEADS", placements: [],
      })),
      pagination: { page, pageSize: 25, totalItems: 26, totalPages: 2, hasNextPage: page === 1, hasPreviousPage: page === 2 },
    } as never;
  });
  const pay = vi.spyOn(telegramAdSalesApi, "payLeads").mockResolvedValue(undefined);
  renderWithI18n(<QueryClientProvider client={new QueryClient()}>
    <LeadPaymentModal accounts={[{ id: "cash", isActive: true, name: "Cash", currency: "PLN" } as never]} timezone="UTC" onClose={close} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: /Alice/ }));
  fireEvent.change(screen.getByLabelText("Leads · Alice"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Bob/ }));
  fireEvent.change(screen.getByLabelText("Leads · Bob"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("Price per lead (PLN)"), { target: { value: "1.25" } });
  expect(screen.getByText(/6.25 PLN/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(list.mock.calls[0][0]).toMatchObject({ unpaidLeads: "true" });
  expect(pay).toHaveBeenCalledWith(expect.objectContaining({
    accountId: "cash", currency: "PLN", unitPrice: 1.25,
    sales: [{ saleId: "Alice", count: 2 }, { saleId: "Bob", count: 3 }],
  }));
});

it("clears quantities on currency change and keeps input after a failed payment", async () => {
  const close = vi.fn();
  vi.spyOn(telegramAdSalesApi, "listSalesPage").mockResolvedValue({
    items: ["PLN", "USD"].map(id => ({
      id, advertiserName: id + " buyer", settlementCurrency: id, dealKind: "LEADS", placements: [],
    })),
    pagination: { totalPages: 1 },
  } as never);
  const pay = vi.spyOn(telegramAdSalesApi, "payLeads").mockRejectedValue(new Error("Conflict"));
  renderWithI18n(<QueryClientProvider client={new QueryClient()}>
    <LeadPaymentModal accounts={["PLN", "USD"].map(currency => ({
      id: currency, isActive: true, name: currency + " cash", currency,
    })) as never} timezone="UTC" onClose={close} />
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("checkbox", { name: /PLN buyer/ }));
  expect(screen.getByRole("checkbox", { name: /USD buyer/ }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /PLN cash/ }));
  fireEvent.click(await screen.findByText(/USD cash/));
  expect(screen.queryByLabelText("Leads · PLN buyer")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /USD buyer/ }));
  fireEvent.change(screen.getByLabelText("Price per lead (USD)"), { target: { value: "2" } });
  const button = screen.getByRole("button", { name: "Record payment" });
  expect(button.hasAttribute("disabled")).toBe(true);
  const count = screen.getByLabelText("Leads · USD buyer") as HTMLInputElement;
  fireEvent.change(count, { target: { value: "3" } });
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(pay).toHaveBeenCalledWith(expect.objectContaining({ currency: "USD", sales: [{ saleId: "USD", count: 3 }] }));
  expect(close).not.toHaveBeenCalled();
  expect(count.value).toBe("3");
  expect(screen.getByText("Selected deals · 1")).toBeTruthy();
});
