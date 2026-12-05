import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { consumerFinanceInsightsApi } from "@consumer-finance/web/lib/api/consumer-finance-insights-api";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { useGroshlyReadModel } from "./use-read-model";

vi.mock("./snapshot", () => ({ groshlySnapshot: () => ({}) }));

it("does not start dependent Finance requests from a restored authenticated flag", async () => {
  const botId = "bot-a";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    [...consumerFinanceKeys.root(botId), "groshly-read-model", "unverified"],
    { authenticated: true },
  );
  let rejectStartup!: (error: Error) => void;
  const startupPromise = new Promise<never>((_resolve, reject) => {
    rejectStartup = reject;
  });
  const startup = vi.spyOn(consumerFinanceInsightsApi, "startup").mockReturnValue(startupPromise);
  const reads = [
    vi.spyOn(consumerFinanceLedgerApi, "transactions").mockRejectedValue(new Error("Unexpected Finance read")),
    vi.spyOn(consumerFinanceLedgerApi, "transfers").mockRejectedValue(new Error("Unexpected Finance read")),
    vi.spyOn(consumerFinanceObligationsApi, "debts").mockRejectedValue(new Error("Unexpected Finance read")),
    vi.spyOn(consumerFinanceObligationsApi, "regularPayments").mockRejectedValue(new Error("Unexpected Finance read")),
    vi.spyOn(consumerFinanceInvestmentsApi, "list").mockRejectedValue(new Error("Unexpected Finance read")),
  ];
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  try {
    const { result } = renderHook(() => useGroshlyReadModel(botId, { status: "browser" }), { wrapper });
    await waitFor(() => expect(startup).toHaveBeenCalledOnce());
    expect(result.current.verified).toBe(false);
    for (const read of reads) expect(read).not.toHaveBeenCalled();

    await act(async () => rejectStartup(new Error("Session expired")));
    await waitFor(() => expect(result.current.financeData.isError).toBe(true));
    expect(result.current.verified).toBe(false);
    for (const read of reads) expect(read).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
