import type { DisplayMoney } from "./display-money";

export type CrmAnalyticsPoint = {
  date: string;
  allClients: number;
  taggedClients: number;
  untaggedClients: number;
  buyers: number;
  conversionRate: number;
};

export type CrmAnalyticsSummary = {
  allClients: number;
  taggedClients: number;
  untaggedClients: number;
  buyers: number;
  conversionRate: number;
  averagePaidOrderValue: string;
  currency: string;
  displayAveragePaidOrderValue?: DisplayMoney;
  points: CrmAnalyticsPoint[];
};
