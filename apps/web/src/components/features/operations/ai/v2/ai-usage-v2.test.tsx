import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { aiApi } from "@/lib/features/operations/ai-api";
import { AiLimitRow, AiPeriodMenu, AiSummaryRows } from "./ai-usage-v2";

vi.mock("@/lib/features/operations/ai-api", () => ({ aiApi: { configuration: vi.fn() } }));

it("shows spend as rows", () => {
  const totals = (knownCost: string) => ({ knownCost, requests: 4, unpricedRequests: 1 });
  render(<AiSummaryRows summary={{ today: totals("1"), sevenDays: totals("2"), month: totals("3") } as never} />);

  for (const title of ["Today", "7 days", "This month"]) expect(screen.getByText(title)).toBeInTheDocument();
  expect(screen.getAllByText("4 requests")).toHaveLength(3);
  expect(screen.getAllByText("1 unpriced")).toHaveLength(3);
});

it("keeps the period under the menu and a chosen one visible until cleared", () => {
  const open = vi.fn();
  const clear = vi.fn();
  render(<AiPeriodMenu chosen={{ from: "2026-12-01", to: "2026-12-10" }} onOpen={open} onClear={clear} />);

  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Period" }));
  expect(open).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "01.12.2026 – 10.12.2026" }));
  expect(clear).toHaveBeenCalled();
});

it("shows the limit as a row that opens its form", async () => {
  vi.mocked(aiApi.configuration).mockResolvedValue({ settings: { monthlyBudget: "100" } } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AiLimitRow workspaceId="w" reached={false}><p>limit form</p></AiLimitRow>
    </QueryClientProvider>,
  );

  expect(await screen.findByText(/\$100/)).toBeInTheDocument();
  expect(screen.queryByText("limit form")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Monthly limit/ }));
  expect(screen.getByText("limit form")).toBeInTheDocument();
});
