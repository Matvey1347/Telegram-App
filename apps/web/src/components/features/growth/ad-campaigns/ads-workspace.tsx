"use client";

import { X } from "lucide-react";

import type { ReactNode } from "react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useModalAction } from "@/hooks/use-modal-action";
import { AdCampaignsTable } from "@/components/features/growth/ad-campaigns/campaigns-table";
import { CampaignsTableSkeleton } from "@/components/features/growth/ad-campaigns/campaigns-table-skeleton";
import { AdsFiltersPanel } from "@/components/features/growth/ad-campaigns/ads-filters-panel";
import { PromoClientFilter, PromoLeadTypeFilter } from "./promo-library-filter-fields";
import type { PromoClient } from "./promo-form-model";
import { FilterSurface, useFilterPresentation } from "@/components/ui/filter-presentation";
import { useAdsChannelScopeState } from "@/components/features/growth/ad-campaigns/ads-channel-scope-filter";
import { PromoPreviewModal } from "@/components/features/growth/ad-campaigns/promo-preview-modal";
import { PromoFormModal } from "@/components/features/growth/ad-campaigns/promo-form-modal";
import { usePromoDeepLink } from "@/components/features/growth/ad-campaigns/use-promo-deep-link";
import { type AdCampaignSort } from "@/components/features/growth/ad-campaigns/ad-campaign-sort-menu";
import { adCampaignsApi, adHypothesesApi, promosApi, type AdHypothesis, type Promo } from "@/lib/api";
import { adCampaignKeys, adHypothesisKeys, telegramChannelKeys } from "@/lib/query-keys";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { useAdCampaignMutations } from "@/components/features/growth/ad-campaigns/use-ad-campaign-mutations";
import { useCampaignInviteLinkRefresh } from "@/components/features/growth/ad-campaigns/use-campaign-invite-link-refresh";
import { ErrorState, Button, ConfirmDeleteModal, EmptyState, PageHeader } from "@/components/ui/primitives";
import { useCreateRequest } from "@/hooks/use-create-request";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { useAppToast } from "@/providers/toast-provider";
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import { PromoLibraryTabs, usePromoLibraryTab } from "./promo-library-tabs";
import { useRememberedTab } from "@/hooks/use-remembered-tab";
import { type AdCampaignsViewMode } from "@/components/features/growth/ad-campaigns/ad-campaign-route-state";
import { Pagination, THREE_COLUMN_GRID_PAGE_SIZES } from "@/components/ui/pagination";
import { usePagination } from "@/hooks/use-pagination";
import { adsSectionHeader } from "@/components/features/growth/ad-campaigns/ads-section-header";
import { HypothesisFormModal } from "@/components/features/growth/ad-campaigns/hypothesis-form-modal";
import { CampaignModal } from "@/components/features/growth/ad-campaigns/campaign-form-modal";
import { useAdsWorkspaceReads } from "./use-ads-workspace-reads";
import { AdsHeaderActions } from "./ads-header-actions";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { PurchaseRows } from "./v2/purchase-rows";
import { PurchasesHeader, PURCHASES_VIEWS } from "./v2/purchases-header";
import { useAdsFilterVisibility } from "./use-ads-filter-visibility";
import { PromosSection } from "./ads-workspace-promos";
import { CampaignSelectRow, HypothesesSection, HypothesisCampaignsModal, HypothesisInviteLinkHistoryModal } from "./ads-workspace-hypotheses";

function isOwnTelegramChannel(channel: any) {
  return Array.isArray(channel?.adminLinks) && channel.adminLinks.length > 0;
}
export function AdCampaignsPage({
  sectionTabs,
  topSection,
  filtersOpen, filterPresentation,
}: {
  sectionTabs: ReactNode;
  topSection: "campaigns" | "hypotheses" | "promo";
  filtersOpen: boolean; filterPresentation: ReturnType<typeof useFilterPresentation>;
}) {
  const { t } = useI18n();
  const displayCurrency = useFinanceValuationCurrency();
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const { pushToast } = useAppToast();
  const campaignAction = useModalAction();
  const promoAction = useModalAction();
  const hypothesisAction = useModalAction();
  const deleteAction = useModalAction();
  const [createOpen, setCreateOpen] = useState(false);
  const { workspace: authWorkspace } = useAuth();
  const canCreateCampaign = workspaceCan(authWorkspace?.access, "advertising.create");
  useCreateRequest(["purchase"], () => setCreateOpen(true), canCreateCampaign);
  const canEditCampaign = workspaceCan(authWorkspace?.access, "advertising.editAny");
  const canDeleteCampaign = workspaceCan(authWorkspace?.access, "advertising.deleteAny");
  const [editing, setEditing] = useState<any | null>(null);
  const [editingCampaignLoading, setEditingCampaignLoading] = useState(false);
  const editingCampaignRequest = useRef(0);
  const [deleting, setDeleting] = useState<any | null>(null);
  const [channelScopeFilter, setChannelScopeFilter] = useState("");
  const channelScopeState = useAdsChannelScopeState();
  const [promoTab, setPromoTab] = usePromoLibraryTab(authWorkspace?.id);
  const [promoClient, setPromoClient] = useState<PromoClient | null>(null);
  const [promoLeadType, setPromoLeadType] = useState("");
  const dialogFilters = filterPresentation.design === "v2";
  const filterPromoByClient = dialogFilters && topSection === "promo" && promoTab === "client";
  const filterPromoByType = dialogFilters && topSection === "promo" && promoTab === "leads";
  const hideChannelScope = filterPromoByClient || filterPromoByType;
  const viewMode: AdCampaignsViewMode =
    topSection === "promo"
      ? "promos"
      : topSection === "hypotheses"
        ? "hypotheses"
        : "campaigns";
  const [search, setSearch] = useState("");
  const v2Purchases = useIsV2() && viewMode === "campaigns";
  const [, toggleFilters] = useAdsFilterVisibility();
  const [purchasesView, setPurchasesView] = useRememberedTab({
    scope: "ads-purchases-view",
    workspaceId: authWorkspace?.id,
    allowedValues: PURCHASES_VIEWS,
    defaultValue: "rows",
  });
  const CampaignList = v2Purchases && purchasesView === "rows" ? PurchaseRows : AdCampaignsTable;
  const [sort, setSort] = useState<AdCampaignSort>("date_desc");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [hypothesisFormOpen, setHypothesisFormOpen] = useState(false);
  const [editingHypothesis, setEditingHypothesis] =
    useState<AdHypothesis | null>(null);
  const [editingHypothesisLoading, setEditingHypothesisLoading] =
    useState(false);
  const editingHypothesisRequest = useRef(0);
  const [deletingHypothesis, setDeletingHypothesis] =
    useState<AdHypothesis | null>(null);
  const [previewHypothesis, setPreviewHypothesis] =
    useState<AdHypothesis | null>(null);
  const [historyHypothesis, setHistoryHypothesis] =
    useState<AdHypothesis | null>(null);
  const [promoFormOpen, setPromoFormOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<Promo | null>(null);
  const [deletingPromo, setDeletingPromo] = useState<Promo | null>(null);
  const [previewPromo, setPreviewPromo] = useState<Promo | null>(null);
  const deferredSearch = useDeferredValue(search.trim());
  const campaignsPagination = usePagination({ initialPageSize: 5 });
  const hypothesesPagination = usePagination({ initialPageSize: 50 });
  const promosPagination = usePagination({ initialPageSize: 48 });

  const { moneySettings, rates, channels, channelNetworks, data, isLoading, isFetching, error, hypothesesPage, hypothesesLoading, hypothesesError, promosPage, promosLoading, promosFetching, promosError, hypotheses, promos } = useAdsWorkspaceReads({
    viewMode, createOpen, editing, hypothesisFormOpen,
    campaignsPagination, hypothesesPagination, promosPagination,
    deferredSearch, channelScopeFilter: hideChannelScope ? "" : channelScopeFilter, promoTab, dateFrom, dateTo, sort,
    promoAdvertiserId: filterPromoByClient ? promoClient?.id : undefined,
    promoLeadType: filterPromoByType ? promoLeadType || undefined : undefined,
  });
const requestedPromoId = searchParams.get("promoId") || "";
  const promoDeepLink = usePromoDeepLink(
    requestedPromoId,
    viewMode === "promos",
  );

  useEffect(() => {
    if (viewMode !== "promos" || !requestedPromoId || !canEditCampaign) return;
    const requestedPromo = promoDeepLink.data;
    if (!requestedPromo) return;
    setEditingPromo((current) =>
      current?.id === requestedPromo.id ? current : requestedPromo,
    );
    setPromoFormOpen(true);
  }, [promoDeepLink.data, requestedPromoId, viewMode, canEditCampaign]);

  const { createMutation, updateMutation, deleteMutation } =
    useAdCampaignMutations();
  const excludeMutation = useMutation({
    mutationFn: ({
      id,
      excludeFromAnalytics,
    }: {
      id: string;
      excludeFromAnalytics: boolean;
    }) => adCampaignsApi.updateAnalyticsInput(id, { excludeFromAnalytics }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ad-campaigns"] });
    },
    onError: (error) =>
      pushToast(
        getErrorMessage(error, "Failed to update analytics flag."),
        "error",
      ),
  });
  const campaignInviteLinkRefresh = useCampaignInviteLinkRefresh();
  const createHypothesisMutation = useMutation({
    mutationFn: adHypothesesApi.create,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adHypothesisKeys.all });
      qc.invalidateQueries({ queryKey: ["ad-campaigns"] });
    },
  });
  const updateHypothesisMutation = useMutation({
    mutationFn: ({ id, payload }: any) => adHypothesesApi.update(id, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adHypothesisKeys.all });
      qc.invalidateQueries({ queryKey: ["ad-campaigns"] });
    },
  });
  const deleteHypothesisMutation = useMutation({
    mutationFn: (id: string) => adHypothesesApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adHypothesisKeys.all });
      qc.invalidateQueries({ queryKey: ["ad-campaigns"] });
    },
  });
  const excludeHypothesisMutation = useMutation({
    mutationFn: ({
      id,
      excludeFromAnalytics,
    }: {
      id: string;
      excludeFromAnalytics: boolean;
    }) =>
      adHypothesesApi.updateCampaignAnalyticsInput(id, excludeFromAnalytics),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adCampaignKeys.list() });
      void qc.invalidateQueries({ queryKey: telegramChannelKeys.lists() });
      void qc.invalidateQueries({ queryKey: telegramChannelKeys.cardLists() });
      void qc.invalidateQueries({
        queryKey: telegramChannelKeys.trafficAttributions(),
      });
      qc.invalidateQueries({ queryKey: adHypothesisKeys.all });
      pushToast(
        "Hypothesis analytics flag updated for all linked campaigns.",
        "success",
      );
    },
    onError: (error) =>
      pushToast(
        getErrorMessage(error, "Failed to update hypothesis analytics flag."),
        "error",
      ),
  });
  const createPromoMutation = useMutation({
    mutationFn: promosApi.create,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["promos"] });
      qc.invalidateQueries({ queryKey: ["channel-promos"] });
    },
  });
  const updatePromoMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<Promo> }) =>
      promosApi.update(id, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["promos"] });
      qc.invalidateQueries({ queryKey: ["channel-promos"] });
    },
  });
  const deletePromoMutation = useMutation({
    mutationFn: (id: string) => promosApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["promos"] });
      qc.invalidateQueries({ queryKey: ["channel-promos"] });
    },
  });

  const campaigns = data?.items ?? [];
  const ownTelegramChannels = useMemo(
    () => (channels ?? []).filter(isOwnTelegramChannel),
    [channels],
  );
  const showCampaignsInitialLoading =
    viewMode === "campaigns" && (isLoading || isFetching);
  const showHypothesesInitialLoading = hypothesesLoading && !hypotheses.length;
  const showPromosLoading = promosLoading || promosFetching;
  const visibleCampaigns = campaigns;
  const visibleHypotheses = hypotheses;
  const visiblePromos = promos;
  const sectionHeaderKeys: Record<typeof topSection, { title: TranslationKey; subtitle: TranslationKey; action: TranslationKey }> = {
    campaigns: { title: "ads.campaigns_title", subtitle: "ads.campaigns_subtitle", action: "ads.create_campaign" },
    hypotheses: { title: "ads.hypotheses_title", subtitle: "ads.hypotheses_subtitle", action: "ads.create_hypothesis" },
    promo: { title: "ads.promo_title", subtitle: "ads.promo_subtitle", action: "ads.create_promo" },
  };
  const headerKeys = sectionHeaderKeys[topSection];
  const sectionHeader = {
    ...adsSectionHeader(topSection),
    title: t(headerKeys.title),
    subtitle: t(headerKeys.subtitle),
    actionLabel: t(headerKeys.action),
  };
  const openCreateForCurrentView = () => {
    if (viewMode === "hypotheses") {
      setEditingHypothesis(null);
      setHypothesisFormOpen(true);
      return;
    }
    if (viewMode === "promos") {
      setEditingPromo(null);
      setPromoFormOpen(true);
      return;
    }
    setCreateOpen(true);
  };

  const filterSummary = [
    search,
    [dateFrom, dateTo].filter(Boolean).join(" – "),
    channelScopeFilter && `${t("ads.channels")}: ${channelScopeFilter.split(",").length}`,
  ].filter(Boolean).join(" · ");
  const clearFilters = () => {
    setSearch("");
    setDateFrom("");
    setDateTo("");
    setChannelScopeFilter("");
    channelScopeState.setSelectedNetworkId("");
    channelScopeState.setSelectedChannelIds([]);
    campaignsPagination.resetPage();
  };

  const dialogSummary = [
    search.trim(),
    filterPromoByClient && promoClient?.displayName,
    filterPromoByType && promoLeadType,
    !hideChannelScope && channelScopeFilter && `${t("ads.channels")}: ${channelScopeFilter.split(",").length}`,
  ].filter(Boolean).join(" · ");
  const clearDialogFilters = () => {
    setSearch("");
    if (filterPromoByClient) setPromoClient(null);
    if (filterPromoByType) setPromoLeadType("");
    if (!hideChannelScope) {
      setChannelScopeFilter("");
      channelScopeState.setSelectedNetworkId("");
      channelScopeState.setSelectedChannelIds([]);
    }
    hypothesesPagination.resetPage();
    promosPagination.resetPage();
  };

  return (
    <>
      {v2Purchases ? (
        <PurchasesHeader
          title={sectionHeader.title}
          createLabel={sectionHeader.actionLabel}
          onCreate={canCreateCampaign ? openCreateForCurrentView : undefined}
          view={purchasesView}
          onToggleView={() => setPurchasesView(purchasesView === "rows" ? "table" : "rows")}
          onFilters={() => filterPresentation.isMobile ? filterPresentation.setOpen(true) : toggleFilters()}
          activeFilter={filterSummary ? { label: filterSummary, clear: clearFilters } : undefined}
          extra={<AdsHeaderActions>{null}</AdsHeaderActions>}
        />
      ) : <PageHeader
        title={sectionHeader.title}
        subtitle={sectionHeader.subtitle}
        action={
          <AdsHeaderActions>
            {viewMode === "hypotheses" || canCreateCampaign ? (
              <Button onClick={openCreateForCurrentView}>
                {sectionHeader.actionLabel}
              </Button>
            ) : null}
          </AdsHeaderActions>
        }
      />}
      {sectionTabs}
      {dialogFilters && dialogSummary && (
        <div className="nx-chips mb-4">
          <button type="button" className="max-w-full" aria-label={`${t("common.clear")}: ${dialogSummary}`} onClick={() => {
            clearDialogFilters();
            document.getElementById(filterPresentation.triggerId)?.focus();
          }}>
            <span className="min-w-0 break-words">{dialogSummary}</span>
            <X size={16} className="shrink-0" aria-hidden />
          </button>
        </div>
      )}
      <FilterSurface presentation={filterPresentation} desktopOpen={filtersOpen}>
          <AdsFiltersPanel
            viewMode={viewMode}
            dialog={dialogFilters}
            extra={filterPromoByClient ? <PromoClientFilter value={promoClient} onChange={(client) => {
              setPromoClient(client);
              promosPagination.resetPage();
            }} /> : filterPromoByType ? <PromoLeadTypeFilter value={promoLeadType} onChange={(type) => {
              setPromoLeadType(type);
              promosPagination.resetPage();
            }} /> : undefined}
            networks={channelNetworks ?? []}
            channels={ownTelegramChannels}
            channelScopeState={channelScopeState}
            onChannelScopeChange={(channelIds) => setChannelScopeFilter(channelIds.join(","))}
            search={search}
            setSearch={setSearch}
            resetPage={() => {
              campaignsPagination.resetPage();
              hypothesesPagination.resetPage();
              promosPagination.resetPage();
            }}
            dateFrom={dateFrom}
            dateTo={dateTo}
            setDateFrom={setDateFrom}
            setDateTo={setDateTo}
            sort={sort}
            setSort={setSort}
          />
          {dialogFilters && (
            <Button type="button" variant="secondary" className="mt-3" onClick={clearDialogFilters}>
              {t("common.clear")}
            </Button>
          )}
      </FilterSurface>

      {showCampaignsInitialLoading ? <CampaignsTableSkeleton /> : null}
      {viewMode === "campaigns" && error ? (
        <ErrorState text="Failed to load campaigns." />
      ) : null}
      {viewMode === "campaigns" &&
      !showCampaignsInitialLoading &&
      visibleCampaigns.length ? (
        <CampaignList
          campaigns={visibleCampaigns}
          showHypotheses={false}
          moneySettings={moneySettings}
          rates={rates}
          onEdit={!canEditCampaign ? undefined : async (campaign) => {
            const requestId = ++editingCampaignRequest.current;
            setEditing(campaign);
            setEditingCampaignLoading(true);
            try {
              const detail = await adCampaignsApi.get(campaign.id);
              if (editingCampaignRequest.current === requestId) {
                setEditing(detail);
              }
            } catch (error) {
              if (editingCampaignRequest.current === requestId) {
                setEditing(null);
              }
              pushToast(
                getErrorMessage(error, "Failed to load campaign."),
                "error",
              );
            } finally {
              if (editingCampaignRequest.current === requestId) {
                setEditingCampaignLoading(false);
              }
            }
          }}
          onDelete={canDeleteCampaign ? setDeleting : undefined}
          onToggleExclude={!canEditCampaign ? undefined : (campaign, excludeFromAnalytics) =>
            excludeMutation.mutate({ id: campaign.id, excludeFromAnalytics })
          }
          onRefreshInviteLinks={!canEditCampaign ? undefined : (campaign) =>
            campaignInviteLinkRefresh.refreshInviteLinks(campaign)
          }
          refreshingInviteLinkCampaignId={
            campaignInviteLinkRefresh.refreshingCampaignId ?? null
          }
          inviteLinkRefreshProgress={campaignInviteLinkRefresh.progress}
          onOpenPromo={async (promo) => {
            try {
              setPreviewPromo(await promosApi.get(promo.id));
            } catch (error) {
              pushToast(
                getErrorMessage(error, "Failed to load promo."),
                "error",
              );
            }
          }}
        />
      ) : null}
      {viewMode === "campaigns" &&
      !showCampaignsInitialLoading &&
      !error &&
      !visibleCampaigns.length ? (
        <EmptyState text="No campaigns" />
      ) : null}
      {viewMode === "campaigns" && data ? (
        <Pagination
          {...data.pagination}
          pageSizeOptions={[5]}
          onPageChange={campaignsPagination.setPage}
          onPageSizeChange={campaignsPagination.setPageSize}
          loading={isFetching}
        />
      ) : null}

      {viewMode === "hypotheses" ? (
        <HypothesesSection
          hypotheses={visibleHypotheses}
          loading={showHypothesesInitialLoading}
          error={hypothesesError}
          moneySettings={moneySettings}
          onEdit={async (hypothesis) => {
            const requestId = ++editingHypothesisRequest.current;
            setEditingHypothesis(hypothesis);
            setHypothesisFormOpen(true);
            setEditingHypothesisLoading(true);
            try {
              const detail = await adHypothesesApi.get(hypothesis.id, displayCurrency);
              if (editingHypothesisRequest.current === requestId) {
                setEditingHypothesis(detail);
              }
            } catch (error) {
              if (editingHypothesisRequest.current === requestId) {
                setHypothesisFormOpen(false);
                setEditingHypothesis(null);
              }
              pushToast(
                getErrorMessage(error, "Failed to load hypothesis."),
                "error",
              );
            } finally {
              if (editingHypothesisRequest.current === requestId) {
                setEditingHypothesisLoading(false);
              }
            }
          }}
          onDelete={setDeletingHypothesis}
          onOpenCampaigns={setPreviewHypothesis}
          onOpenHistory={setHistoryHypothesis}
          onToggleExclude={(hypothesis, excludeFromAnalytics) =>
            excludeHypothesisMutation.mutate({
              id: hypothesis.id,
              excludeFromAnalytics,
            })
          }
        />
      ) : null}
      {viewMode === "hypotheses" && hypothesesPage ? (
        <Pagination
          {...hypothesesPage.pagination}
          onPageChange={hypothesesPagination.setPage}
          onPageSizeChange={hypothesesPagination.setPageSize}
          loading={hypothesesLoading}
        />
      ) : null}
      {viewMode === "promos" ? (
        <PromoLibraryTabs
          value={promoTab}
          onChange={(tab) => {
            setPromoTab(tab);
            promosPagination.resetPage();
          }}
        />
      ) : null}
      {viewMode === "promos" ? (
        <PromosSection
          access={authWorkspace?.access}
          promos={showPromosLoading ? [] : visiblePromos}
          loading={showPromosLoading}
          error={promosError}
          onEdit={async (promo) => {
            try {
              setEditingPromo(await promosApi.get(promo.id));
              setPromoFormOpen(true);
            } catch (error) {
              pushToast(
                getErrorMessage(error, "Failed to load promo."),
                "error",
              );
            }
          }}
          onDelete={setDeletingPromo}
          onToggleClient={(promo) => {
            void updatePromoMutation.mutateAsync({ id: promo.id, payload: { isClient: !promo.isClient } })
              .then(() => pushToast("Promo category updated.", "success"))
              .catch((error) => pushToast(getErrorMessage(error, "Failed to update promo category."), "error"));
          }}
          onToggleArchive={(promo) => {
            void promosApi.setArchived(promo.id, !promo.archivedAt).then(() => {
              void qc.invalidateQueries({ queryKey: ["promos"] });
              void qc.invalidateQueries({ queryKey: ["channel-promos"] });
              pushToast(promo.archivedAt ? "Promo restored." : "Promo archived.", "success");
            }).catch((error) => pushToast(getErrorMessage(error, "Failed to update promo archive."), "error"));
          }}
        />
      ) : null}
      {viewMode === "promos" && promosPage ? (
        <Pagination
          {...promosPage.pagination}
          pageSizeOptions={THREE_COLUMN_GRID_PAGE_SIZES}
          onPageChange={promosPagination.setPage}
          onPageSizeChange={promosPagination.setPageSize}
          loading={promosLoading}
        />
      ) : null}

      <CampaignModal
        open={createOpen}
        title="Create Campaign"
        channels={channels ?? []}
        submitting={campaignAction.pending}
        onClose={() => setCreateOpen(false)}
        onSubmit={async (v: any) => {
          await campaignAction.run(() => createMutation.mutateAsync(v), {
            successMessage: "Campaign created.",
            errorMessage: (error) => getErrorMessage(error, "Failed to create campaign."),
            rethrow: true,
          });
          setCreateOpen(false);
        }}
      />
      <CampaignModal
        open={!!editing}
        title="Edit Campaign"
        loading={editingCampaignLoading}
        submitting={campaignAction.pending}
        channels={channels ?? []}
        initial={editing ?? undefined}
        onClose={() => {
          editingCampaignRequest.current += 1;
          setEditingCampaignLoading(false);
          setEditing(null);
        }}
        onSubmit={async (v: any) => {
          if (!editing) return;
          const campaignId = editing.id;
          await campaignAction.run(
            () => updateMutation.mutateAsync({ id: campaignId, payload: v }),
            {
              successMessage: "Campaign updated.",
              errorMessage: (error) => getErrorMessage(error, "Failed to update campaign."),
              rethrow: true,
            },
          );
          setEditing(null);
        }}
      />
      <PromoFormModal
        open={promoFormOpen}
        title={editingPromo ? "Edit Promo" : "Create Promo"}
        initial={editingPromo ?? undefined}
        defaultIsClient={promoTab === "client"}
        defaultIsLeads={promoTab === "leads"}
        saving={promoAction.pending}
        onClose={() => {
          setPromoFormOpen(false);
          setEditingPromo(null);
        }}
        onSubmit={async (payload) => {
          const currentPromo = editingPromo;
          await promoAction.run(
            () =>
              currentPromo
                ? updatePromoMutation.mutateAsync({ id: currentPromo.id, payload })
                : createPromoMutation.mutateAsync(payload),
            {
              successMessage: currentPromo ? "Promo updated." : "Promo created.",
              errorMessage: (error) =>
                getErrorMessage(error, currentPromo ? "Failed to update promo." : "Failed to create promo."),
              rethrow: true,
            },
          );
          setPromoFormOpen(false);
          setEditingPromo(null);
        }}
        channels={ownTelegramChannels}
      />
      <PromoPreviewModal
        promo={previewPromo}
        onClose={() => setPreviewPromo(null)}
      />
      <HypothesisFormModal
        open={hypothesisFormOpen}
        hypothesis={editingHypothesis}
        loading={editingHypothesisLoading}
        channels={ownTelegramChannels}
        renderCampaign={(campaign, checked, onToggle) => (
          <CampaignSelectRow
            campaign={campaign}
            checked={checked}
            moneySettings={moneySettings}
            onToggle={onToggle}
          />
        )}
        isSubmitting={hypothesisAction.pending}
        onClose={() => {
          editingHypothesisRequest.current += 1;
          setEditingHypothesisLoading(false);
          setHypothesisFormOpen(false);
          setEditingHypothesis(null);
        }}
        onSubmit={async (payload) => {
          const currentHypothesis = editingHypothesis;
          await hypothesisAction.run(
            () =>
              currentHypothesis
                ? updateHypothesisMutation.mutateAsync({ id: currentHypothesis.id, payload })
                : createHypothesisMutation.mutateAsync(payload),
            {
              successMessage: currentHypothesis ? "Hypothesis updated." : "Hypothesis created.",
              errorMessage: (error) =>
                getErrorMessage(
                  error,
                  currentHypothesis ? "Failed to update hypothesis." : "Failed to create hypothesis.",
                ),
              rethrow: true,
            },
          );
          setHypothesisFormOpen(false);
          setEditingHypothesis(null);
        }}
      />
      <HypothesisCampaignsModal
        hypothesis={previewHypothesis}
        moneySettings={moneySettings}
        rates={rates}
        onClose={() => setPreviewHypothesis(null)}
      />
      <HypothesisInviteLinkHistoryModal
        hypothesis={historyHypothesis}
        onClose={() => setHistoryHypothesis(null)}
      />
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={deleting?.title ?? "campaign"}
        autoCloseOnConfirm={false}
        pending={deleteAction.pending}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const deletingId = deleting.id;
          return deleteAction.run(() => deleteMutation.mutateAsync(deletingId), {
            successMessage: "Campaign deleted.",
            errorMessage: (error) => getErrorMessage(error, "Failed to delete campaign."),
          });
        }}
        label="Delete"
      />
      <ConfirmDeleteModal
        open={!!deletingHypothesis}
        entityName={deletingHypothesis?.name ?? "hypothesis"}
        description="This deletes only the hypothesis. Campaigns remain untouched."
        autoCloseOnConfirm={false}
        pending={deleteAction.pending}
        onClose={() => setDeletingHypothesis(null)}
        onConfirm={async () => {
          if (!deletingHypothesis) return;
          const hypothesisId = deletingHypothesis.id;
          return deleteAction.run(() => deleteHypothesisMutation.mutateAsync(hypothesisId), {
            successMessage: "Hypothesis deleted.",
            errorMessage: (error) => getErrorMessage(error, "Failed to delete hypothesis."),
          });
        }}
        label="Delete"
      />
      <ConfirmDeleteModal
        open={!!deletingPromo}
        entityName={deletingPromo?.title ?? "promo"}
        autoCloseOnConfirm={false}
        pending={deleteAction.pending}
        onClose={() => setDeletingPromo(null)}
        onConfirm={async () => {
          if (!deletingPromo) return;
          const promoId = deletingPromo.id;
          return deleteAction.run(() => deletePromoMutation.mutateAsync(promoId), {
            successMessage: "Promo deleted.",
            errorMessage: (error) => getErrorMessage(error, "Failed to delete promo."),
          });
        }}
        label="Delete"
      />
    </>
  );
}
function getErrorMessage(error: unknown, fallback: string) {
  const responseMessage = (error as any)?.response?.data?.message;
  if (Array.isArray(responseMessage)) return responseMessage.join(", ");
  if (typeof responseMessage === "string" && responseMessage.trim())
    return responseMessage;
  return fallback;
}
