export type CampaignKpiThresholds = {
  targetCpaFrom: number | null;
  targetCpa: number | null;
  acceptableCpaFrom: number | null;
  acceptableCpa: number | null;
  stopCpaFrom: number | null;
};

export type AdCampaignResultMoney = {
  currency: string;
  rateUnavailable: boolean;
  spend: number;
  cpa: number | null;
  activeCpa?: number | null;
  peakCpa: number | null;
  kpi: (CampaignKpiThresholds & {
    status: ReturnType<typeof classifyCampaignCpa>;
  }) | null;
};

export function classifyCampaignCpa(value: number | null, {
  targetCpaFrom, targetCpa, acceptableCpaFrom, acceptableCpa, stopCpaFrom,
}: CampaignKpiThresholds) {
  if (value == null) return "unknown";
  if (targetCpa != null && value <= targetCpa) return "good";
  if (stopCpaFrom != null && value >= stopCpaFrom) return "bad";
  if (targetCpa != null && stopCpaFrom != null) return "acceptable";
  const inRange = (from: number | null, to: number | null) =>
    (from != null || to != null) &&
    (from == null || value >= from) &&
    (to == null || value <= to);
  if (inRange(targetCpaFrom, targetCpa)) return "good";
  if (inRange(acceptableCpaFrom, acceptableCpa)) return "acceptable";
  return "unknown";
}
