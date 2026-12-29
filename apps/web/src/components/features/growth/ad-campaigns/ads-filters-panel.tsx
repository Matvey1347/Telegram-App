"use client";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { Card, DateRangeInput, FormField, Input } from "@/components/ui/primitives";
import { AdsChannelScopeFilter, type useAdsChannelScopeState } from "./ads-channel-scope-filter";
import { AdCampaignSortMenu, type AdCampaignSort } from "./ad-campaign-sort-menu";

type AdsViewMode = "campaigns" | "hypotheses" | "promos";

export function AdsFiltersPanel({
  viewMode,
  dialog,
  extra,
  networks,
  channels,
  onChannelScopeChange,
  channelScopeState,
  search,
  setSearch,
  resetPage,
  dateFrom,
  dateTo,
  setDateFrom,
  setDateTo,
  sort,
  setSort,
  showSort = true,
}: {
  viewMode: AdsViewMode;
  dialog?: boolean;
  extra?: ReactNode;
  networks: TelegramChannelNetwork[];
  channels: TelegramChannel[];
  onChannelScopeChange: (channelIds: string[]) => void;
  channelScopeState: ReturnType<typeof useAdsChannelScopeState>;
  search: string;
  setSearch: Dispatch<SetStateAction<string>>;
  resetPage: () => void;
  dateFrom: string;
  dateTo: string;
  setDateFrom: (value: string) => void;
  setDateTo: (value: string) => void;
  sort: AdCampaignSort;
  setSort: (value: AdCampaignSort) => void;
  /** Off when the page shows the sorting above the list. */
  showSort?: boolean;
}) {
  const { t } = useI18n();
  const Container = dialog ? "div" : Card;
  return (
    <Container className={dialog ? "pt-1" : "mb-4"}>
      <div data-campaign-filter-dialog={dialog && viewMode === "campaigns" ? "" : undefined} className={`grid min-w-0 gap-3 ${dialog ? "" : "md:grid-cols-2"} ${dialog ? "" : viewMode === "campaigns" ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)_auto] lg:items-end" : "lg:max-w-4xl"}`}>
        {extra ?? (
          <AdsChannelScopeFilter
            networks={networks}
            channels={channels}
            state={channelScopeState}
            floatingLabel={dialog}
            onChange={(channelIds) => {
              onChannelScopeChange(channelIds);
              resetPage();
            }}
          />
        )}
        <FormField as="label" className="min-w-0" label={t("ads.search")}>
          <Input
            className="h-[42px]"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              resetPage();
            }}
            placeholder={
              viewMode === "campaigns"
                ? t("ads.campaign_search")
                : viewMode === "promos"
                  ? t("ads.promo_search")
                  : t("ads.hypothesis_search")
            }
          />
        </FormField>
        {viewMode === "campaigns" ? (
          <div className="min-w-0">
            <FormField label={t("ads.period")}>
              <DateRangeInput
                from={dateFrom}
                to={dateTo}
                onChange={(range) => {
                  setDateFrom(range.from);
                  setDateTo(range.to);
                  resetPage();
                }}
              />
            </FormField>
          </div>
        ) : null}
        {viewMode === "campaigns" && showSort ? (
          <div className="space-y-1 justify-self-start md:justify-self-end">
            <span className="flex min-h-7 items-center text-sm opacity-0" aria-hidden="true">{t("ads.sort_by")}</span>
            <AdCampaignSortMenu
              value={sort}
              onChange={(value) => {
                setSort(value);
                resetPage();
              }}
            />
          </div>
        ) : null}
      </div>
    </Container>
  );
}
