"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { legacyPromoTarget } from "@/lib/features/growth/promo-redirect";
import { useAdsFilterVisibility } from "@/components/features/growth/ad-campaigns/use-ads-filter-visibility";
import { FilterButton, useFilterPresentation } from "@/components/ui/filter-presentation";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdsSectionTabs, useAdsSection, type AdsSection } from "@/components/features/growth/ad-campaigns/ads-section-tabs";
import { adsSectionHeader } from "@/components/features/growth/ad-campaigns/ads-section-header";
import { useUiText } from "@/i18n/ui-text";
import { AdCampaignsPage } from "@/components/features/growth/ad-campaigns/ads-workspace";

function AdCampaignSectionSkeleton() {
  const tx = useUiText();
  const section = useAdsSection();
  const v2 = useIsV2(), ru = useOptionalI18n()?.locale === "ru";
  const header = adsSectionHeader(section, v2 && ru);

  return (
    <AppShell>
      <PageHeader title={tx(header.title)} subtitle={header.subtitle && tx(header.subtitle)} />
      <AdsSectionTabs value={section} />
      <div
        role="status"
        aria-label={tx("Loading promotion section")}
        aria-busy="true"
        className="space-y-4"
      >
        <div className="h-10 w-full animate-pulse rounded-lg bg-neutral-900" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              key={index}
              className="h-48 animate-pulse rounded-xl border border-neutral-800 bg-neutral-900/70"
            />
          ))}
        </div>
      </div>
    </AppShell>
  );
}

const LazyCrossPromotionPlansPage = dynamic(
  () =>
    import("@/components/features/growth/ad-campaigns/cross-promotion-plans-page").then(
      (module) => module.CrossPromotionPlansPage,
    ),
  { loading: () => <AdCampaignSectionSkeleton /> },
);

export default function AdsPage() {
  const rememberedSection = useAdsSection();
  const router = useRouter();
  const params = useSearchParams();
  const redirect = legacyPromoTarget(params.toString());
  useEffect(() => {
    if (redirect) router.replace(`${redirect}${window.location.hash}`);
  }, [redirect, router]);
  const section: AdsSection = rememberedSection === "promo" ? "campaigns" : rememberedSection;
  const [filtersOpen, toggleFilters] = useAdsFilterVisibility();
  const v2 = useIsV2();
  const filterPresentation = useFilterPresentation(v2 ? "v2" : undefined);
  const showFilterToggle = ["campaigns", "hypotheses", "promo"].includes(section);
  const sectionTabs = (
    <AdsSectionTabs
      value={section}
      trailing={showFilterToggle ? <FilterButton presentation={filterPresentation} desktopOpen={filtersOpen} toggleDesktop={toggleFilters} /> : undefined}
    />
  );
  if (redirect) return null;
  return section === "mutual-promotion" || section === "own-promotion" ? (
    <LazyCrossPromotionPlansPage
      kind="DIRECT_MUTUAL"
      sectionTabs={sectionTabs}
    />
  ) : (
    <AppShell>
      <AdCampaignsPage
        sectionTabs={sectionTabs}
        topSection={section}
        filtersOpen={filtersOpen}
        filterPresentation={filterPresentation}
      />
    </AppShell>
  );
}
