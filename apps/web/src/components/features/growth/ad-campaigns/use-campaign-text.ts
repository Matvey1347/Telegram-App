"use client";

import { useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";

const keys: Record<string, TranslationKey> = {
  "Campaign invite-link trend": "ads.campaign_history",
  "Loading campaign history…": "ads.history_loading",
  "Failed to load campaign history.": "ads.history_error",
  "Invite links breakdown": "ads.links_breakdown",
  "links": "ads.links_count_label",
  "current": "ads.history_current",
  "peak": "ads.history_peak",
  "drop": "ads.history_drop",
  "Campaign": "ads.campaign",
  "Performance": "ads.performance",
  "Actions": "ads.actions",
  "Hypotheses": "ads.hypotheses",
  "Hypothesis": "ads.hypothesis_search",
  "Campaigns": "ads.section_campaigns",
  "Spend": "ads.spend",
  "Attributed": "ads.attributed",
  "Joined": "ads.joined",
  "Pending": "ads.pending",
  "Mixed": "ads.attribution_mixed",
  "Peak": "ads.peak",
  "Exchange rate unavailable": "ads.exchangeRateUnavailable",
  "Drop from peak": "ads.drop_from_peak",
  "Counted since": "ads.counted_since",
  "total on links": "ads.total_on_links",
  "KPI hit": "ads.kpi_hit",
  "KPI ok": "ads.kpi_ok",
  "KPI missed": "ads.kpi_missed",
  "KPI unknown": "ads.kpi_unknown",
  "Excluded": "ads.excluded",
  "Open trend": "ads.open_trend",
  "Edit campaign": "ads.edit_campaign",
  "Refresh invite-link data": "ads.refresh_invite_link_data",
  "Include in analytics": "ads.include_in_analytics",
  "Exclude from analytics": "ads.exclude_from_analytics",
  "Delete campaign": "ads.delete_campaign",
  "Open campaign trend": "ads.open_campaign_trend",
  "CPA is inside target KPI range.": "ads.cpa_is_inside_target_kpi_range",
  "CPA is inside acceptable KPI range.": "ads.cpa_is_inside_acceptable_kpi_range",
  "CPA is inside stop KPI range.": "ads.cpa_is_inside_stop_kpi_range",
  "KPI range or enough CPA data is missing.": "ads.kpi_range_or_enough_cpa_data_is_missing"
};

export function useCampaignText() {
  const i18n = useOptionalI18n();
  const tx = useUiText();
  return (text: string) => keys[text] && i18n ? i18n.t(keys[text]) : tx(text);
}
