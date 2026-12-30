import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FinancePrivacy } from "@consumer-finance/web/components/profile/finance-privacy";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const api = vi.hoisted(() => ({ deleteData: vi.fn() }));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({ consumerFinanceApi: api }));
vi.mock("@consumer-finance/web/components/shared/finance-import-modal", () => ({ FinanceImportModal: () => null }));
vi.mock("@consumer-finance/web/components/portability/finance-portability-history", () => ({ FinancePortabilityHistory: () => null }));

it("keeps the deletion confirmation open and explains an ongoing import", async () => {
  api.deleteData.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
  render(<FinanceFeedbackProvider><QueryClientProvider client={new QueryClient()}><FinancePrivacy botId="bot" locale="en" /></QueryClientProvider></FinanceFeedbackProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Delete all Finance data" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete all Finance data" }));
  expect(await within(dialog).findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
  expect(screen.queryByText("Could not complete this action. Try again.")).not.toBeInTheDocument();
});
