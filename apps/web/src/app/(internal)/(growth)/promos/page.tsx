"use client";

import { AdCampaignsPage } from "@/components/features/growth/ad-campaigns/ads-workspace";
import { AdsSectionTabs } from "@/components/features/growth/ad-campaigns/ads-section-tabs";
import { useAdsFilterVisibility } from "@/components/features/growth/ad-campaigns/use-ads-filter-visibility";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { FilterButton, useFilterPresentation } from "@/components/ui/filter-presentation";

export default function PromosPage() {
  const [filtersOpen, toggleFilters] = useAdsFilterVisibility();
  const v2 = useIsV2();
  const filterPresentation = useFilterPresentation(v2 ? "v2" : undefined);
  const filter = <FilterButton presentation={filterPresentation} desktopOpen={filtersOpen} toggleDesktop={toggleFilters} />;
  return (
    <AppShell>
      <AdCampaignsPage
        topSection="promo"
        filtersOpen={filtersOpen}
        filterPresentation={filterPresentation}
        sectionTabs={v2 ? <div className="mb-5 flex justify-end">{filter}</div> : <AdsSectionTabs value="promo" trailing={filter} />}
      />
    </AppShell>
  );
}
