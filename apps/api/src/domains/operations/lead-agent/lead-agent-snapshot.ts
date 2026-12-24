import type { ChannelTrend } from '../../telegram/telegram-content-agent/content-agent-data.service';

export const LEAD_AGENT = 'lead';

export type MoneyPeriod = {
  income: number;
  expenses: number;
  profit: number;
  adRevenue: number;
  adSpend: number | null;
  sales: number | null;
  traffic: {
    kind: string;
    requests: number | null;
    joined: number | null;
    costPerRequest: number | null;
  }[];
  revenueByChannel: Record<string, number>;
};
export type AudienceChange = { opening: number; closing: number };
export type LeadChannel = ChannelTrend & {
  month: AudienceChange | null;
  previousMonth: AudienceChange | null;
  week: AudienceChange | null;
};
/** Everything the lead agent knows. All numbers are counted by code. */
export type LeadSnapshot = {
  now: Date;
  currency: string;
  money: { current: MoneyPeriod; previous: MoneyPeriod; balance: number };
  channels: LeadChannel[];
  clients: {
    /** Wrote in the last week and got no answer for a day. */
    waiting: number;
    newContacts: number;
    previousNewContacts: number;
    overdueTasks: number;
    plannedPlacements: number;
  };
  ai: {
    month: string;
    spent: number;
    previousSpent: number;
    budget: number | null;
    top: { category: string; cost: number }[];
  };
  agents: {
    key: string;
    name: string;
    enabled: boolean;
    lastRun: { status: string; at: Date; summary: string } | null;
    failed: boolean;
    testing: number;
    kept: number;
    reverted: number;
  }[];
  theories: { title: string; since: string }[];
};
