import type { DashboardRequestPrice } from "@telegram-system/shared";
import type { AxiosInstance } from "axios";
import type { DashboardSummary } from "../../api-types";

export function createDashboardApi(api: AxiosInstance) {
  return {
    setRequestPrice: async (price: DashboardRequestPrice) =>
      (await api.put<DashboardRequestPrice>("/dashboard/request-price", price)).data,
    getSummary: async (params?: { dateFrom?: string; dateTo?: string }) =>
      (await api.get<DashboardSummary>("/dashboard/summary", { params })).data,
  };
}
