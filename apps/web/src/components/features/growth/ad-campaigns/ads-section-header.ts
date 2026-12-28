import type { AdsSection } from "./ads-section-tabs";

export type AdsSectionHeaderKey = AdsSection;

const headers: Record<
  AdsSectionHeaderKey,
  { title: string; subtitle?: string; actionLabel: string }
> = {
  campaigns: {
    title: "Ad campaigns",
    subtitle:
      "Plan paid placements, connect creatives and invite links, and measure acquisition performance.",
    actionLabel: "Create campaign",
  },
  hypotheses: {
    title: "Hypotheses",
    actionLabel: "Create hypothesis",
  },
  promo: {
    title: "Promo creatives",
    actionLabel: "Create promo",
  },
  "mutual-promotion": {
    title: "Mutual promotion",
    subtitle:
      "Manage partner exchanges, own-channel promotions, and folders in one place.",
    actionLabel: "New placement",
  },
  "own-promotion": {
    title: "Own-channel promotion",
    subtitle:
      "Promote one owned channel across the others and compare every placement in one view.",
    actionLabel: "New placement",
  },
};

const promotionRu = {
  title: "ВП",
  subtitle: "Взаимопиар с партнёрами, реклама своих каналов и папки.",
  actionLabel: "Новое ВП",
};

/** English keys, the page translates them. `v2Ru`: the new design calls the section «ВП». */
export function adsSectionHeader(key: AdsSectionHeaderKey, v2Ru = false) {
  return v2Ru && (key === "mutual-promotion" || key === "own-promotion") ? promotionRu : headers[key];
}
