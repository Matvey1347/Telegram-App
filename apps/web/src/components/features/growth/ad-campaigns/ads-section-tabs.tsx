"use client";

import Link from "@/components/navigation/link";
import { useEffect, useRef, type ReactNode } from "react";
import {
  FlaskConical,
  Images,
  Megaphone,
  Repeat2,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { SectionTabs, useIsV2 } from "@/components/layout/v2/section-tabs";
import { useAuth } from "@/hooks/use-auth";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import { useUiText } from "@/i18n/ui-text";

export type AdsSection =
  | "campaigns"
  | "hypotheses"
  | "promo"
  | "mutual-promotion"
  | "own-promotion";

const ADS_SECTIONS: ReadonlyArray<{
  value: AdsSection;
  labelKey: TranslationKey;
  href: string;
  icon: typeof Megaphone;
}> = [
  {
    value: "campaigns",
    labelKey: "ads.section_campaigns",
    href: "/ad-campaigns?section=campaigns",
    icon: Megaphone,
  },
  {
    value: "hypotheses",
    labelKey: "ads.section_hypotheses",
    href: "/ad-campaigns?section=hypotheses",
    icon: FlaskConical,
  },
  {
    value: "promo",
    labelKey: "ads.section_promo",
    href: "/ad-campaigns?section=promo",
    icon: Images,
  },
  {
    value: "mutual-promotion",
    labelKey: "ads.section_mutual",
    href: "/ad-campaigns?section=mutual-promotion",
    icon: Repeat2,
  },
];

export function resolveAdsSection(
  requestedSection: string | null,
  legacyView: string | null,
): AdsSection {
  if (requestedSection === "mutual-promotion") return "mutual-promotion";
  if (requestedSection === "own-promotion") return "own-promotion";
  if (requestedSection === "promo") return "promo";
  if (requestedSection === "hypotheses") return "hypotheses";
  if (legacyView === "promos") return "promo";
  if (legacyView === "hypotheses") return "hypotheses";
  return "campaigns";
}

const ALL_ADS_SECTIONS: readonly AdsSection[] = [
  "campaigns",
  "hypotheses",
  "promo",
  "mutual-promotion",
  "own-promotion",
];

/** URL (`section`/legacy `view`) > device cookie > campaigns. */
export function useAdsSection(): AdsSection {
  const searchParams = useSearchParams();
  const { workspace } = useAuth();
  const requested = searchParams.get("section");
  const legacyView = searchParams.get("view");
  const [section] = useRememberedTab({
    scope: "ads-section",
    workspaceId: workspace?.id,
    allowedValues: ALL_ADS_SECTIONS,
    defaultValue: "campaigns",
    // Unknown ?section= values are ignored (cookie/default), not coerced to campaigns.
    explicitValue: ALL_ADS_SECTIONS.includes(requested as AdsSection) || legacyView === "promos" || legacyView === "hypotheses"
      ? resolveAdsSection(requested, legacyView)
      : null,
  });
  return section;
}

export function AdsSectionTabs({ value, trailing }: { value: AdsSection; trailing?: ReactNode }) {
  const tx = useUiText();
  const { t } = useI18n();
  const v2 = useIsV2();
  const activeTabRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeTabRef.current?.scrollIntoView?.({
      block: "nearest",
      inline: "center",
    });
  }, [value]);

  if (v2) {
    const current = value === "own-promotion" ? "mutual-promotion" : value;
    const tabs = ADS_SECTIONS.filter((section) => section.value !== "promo").map((section) => ({
      id: section.value, label: t(section.labelKey), href: section.href, active: section.value === current,
    }));
    // The action slot stays right of the tabs even when they scroll on a phone.
    return <SectionTabs label={t("navigation.ads")} tabs={tabs} action={trailing} />;
  }

  return (
    <div className="mb-5 flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div
        data-testid="ads-section-tabs-scroll"
        className="w-full min-w-0 max-w-full flex-1 basis-full overflow-x-auto overscroll-x-contain sm:w-auto sm:basis-auto"
      >
      <div
        role="tablist"
        aria-label={tx("Ads sections")}
        className="inline-flex min-w-max rounded-lg border border-neutral-700 bg-neutral-900 p-1"
      >
        {ADS_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <Link
              key={section.value}
              ref={value === section.value ? activeTabRef : undefined}
              href={section.href}
              role="tab"
              aria-selected={value === section.value || (value === "own-promotion" && section.value === "mutual-promotion")}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-4 py-2 text-sm transition ${
                value === section.value || (value === "own-promotion" && section.value === "mutual-promotion")
                  ? "bg-blue-600 text-white"
                  : "text-neutral-300 hover:bg-neutral-800"
              }`}
            >
              <Icon size={16} aria-hidden="true" />
              {t(section.labelKey)}
            </Link>
          );
        })}
      </div>
      </div>
      {trailing}
    </div>
  );
}
