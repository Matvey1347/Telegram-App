import type {
  DashboardComparison as DashboardComparisonResponse,
  DashboardRequestPrice,
  DashboardIntakeTable,
  DashboardIntakeTest,
  DashboardPostcardEvidence,
  DashboardTheoryOutcome,
  DashboardTheoryTest,
  DashboardTheoryTests,
} from "@telegram-system/shared";
import type { AxiosInstance } from "axios";
import type { DashboardSummary } from "../../api-types";

export function createDashboardApi(api: AxiosInstance) {
  return {
    getComparison: async (params: { dateFrom: string; dateTo: string; displayCurrency?: string }) =>
      (
        await api.get<DashboardComparisonResponse>("/dashboard/comparison", {
          params: { ...params, includeSales: false },
        })
      ).data,
    getTheoryEvidence: async (params: { dateFrom: string; dateTo?: string }) =>
      (
        await api.get<DashboardPostcardEvidence>("/dashboard/theory-evidence", {
          params,
        })
      ).data,
    getIntakeTest: async (params: { since: string }) =>
      (await api.get<DashboardIntakeTest>("/dashboard/theories/intake-test", { params }))
        .data,
    getIntakeTable: async () =>
      (await api.get<DashboardIntakeTable>("/dashboard/theories/intake-table")).data,
    getTheories: async () =>
      (await api.get<DashboardTheoryTests>("/dashboard/theories")).data,
    createTheory: async (input: { title: string; startedOn: string }) =>
      (await api.post<DashboardTheoryTest>("/dashboard/theories", input)).data,
    setTheoryStart: async (id: string, startedOn: string) =>
      (await api.post<DashboardTheoryTest>(
        `/dashboard/theories/${encodeURIComponent(id)}/start`, { startedOn },
      )).data,
    completeTheory: async (
      id: string,
      input: { endedOn: string; outcome: DashboardTheoryOutcome },
    ) =>
      (
        await api.post<DashboardTheoryTest>(
          `/dashboard/theories/${encodeURIComponent(id)}/complete`,
          input,
        )
      ).data,
    reopenTheory: async (id: string) =>
      (await api.post<DashboardTheoryTest>(`/dashboard/theories/${encodeURIComponent(id)}/reopen`)).data,
    setRequestPrice: async (price: DashboardRequestPrice) =>
      (await api.put<DashboardRequestPrice>("/dashboard/request-price", price))
        .data,
    getSummary: async (params?: { dateFrom?: string; dateTo?: string; displayCurrency?: string }) =>
      (await api.get<DashboardSummary>("/dashboard/headline", { params })).data,
  };
}
