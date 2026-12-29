import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ access: undefined as unknown, promoId: "", promo: null as unknown }));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: state.access } }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams(state.promoId ? { promoId: state.promoId } : {}) }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key, locale: "en" }),
  useOptionalI18n: () => null,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }),
}));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceValuationCurrency: () => "USD",
}));
vi.mock("./use-ads-workspace-reads", () => ({
  useAdsWorkspaceReads: () => ({
    moneySettings: {}, rates: {}, channels: [], channelNetworks: [],
    data: { items: [{ id: "c1", title: "C1" }], total: 1 },
    isLoading: false, isFetching: false, error: null,
    hypothesesPage: null, hypothesesLoading: false, hypothesesError: null,
    promosPage: null, promosLoading: false, promosFetching: false, promosError: null,
    hypotheses: [], promos: [],
  }),
}));
vi.mock("./use-ad-campaign-mutations", () => ({
  useAdCampaignMutations: () => ({ createMutation: {}, updateMutation: {}, deleteMutation: {} }),
}));
vi.mock("./use-campaign-invite-link-refresh", () => ({
  useCampaignInviteLinkRefresh: () => ({ refreshingCampaignId: null, progress: null, refreshInviteLinks: vi.fn() }),
}));
vi.mock("./use-promo-deep-link", () => ({ usePromoDeepLink: () => ({ data: state.promo }) }));
vi.mock("./promo-form-modal", () => ({ PromoFormModal: ({ open }: { open: boolean }) => open ? <div>Promo editor open</div> : null }));
vi.mock("./ads-channel-scope-filter", () => ({ useAdsChannelScopeState: () => ({}) }));
vi.mock("./ads-filters-panel", () => ({ AdsFiltersPanel: () => null }));
vi.mock("@/components/ui/filter-presentation", () => ({ FilterSurface: () => null, useFilterPresentation: vi.fn() }));
vi.mock("./ads-header-actions", () => ({ AdsHeaderActions: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("./campaigns-table", () => ({
  AdCampaignsTable: (props: { onEdit?: unknown; onDelete?: unknown }) => (
    <div>
      <span>{props.onEdit ? "edit-on" : "edit-off"}</span>
      <span>{props.onDelete ? "delete-on" : "delete-off"}</span>
    </div>
  ),
}));

vi.mock("./ads-workspace-hypotheses", async (original) => ({ ...await original<object>(),
  HypothesesSection: (props: { onEdit?: unknown; onDelete?: unknown; onToggleExclude?: unknown }) => (
    <span>{`hypothesis ${[props.onEdit && "edit", props.onDelete && "delete", props.onToggleExclude && "exclude"].filter(Boolean).join(",") || "read-only"}`}</span>
  ),
}));

import { AdCampaignsPage } from "./ads-workspace";

const renderPage = (topSection: "campaigns" | "promo" | "hypotheses" = "campaigns") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AdCampaignsPage sectionTabs={null} topSection={topSection} filtersOpen={false} filterPresentation={{} as never} />
    </QueryClientProvider>,
  );

describe("AdCampaignsPage write permissions", () => {
  beforeEach(() => {
    state.access = undefined;
    state.promoId = "";
    state.promo = null;
  });

  it("investor sees no create, edit or delete controls", () => {
    state.access = { isOwner: false, permissionKeys: ["advertising.view"] };
    renderPage();
    expect(screen.queryByRole("button", { name: /campaign/i })).toBeNull();
    expect(screen.getByText("edit-off")).toBeTruthy();
    expect(screen.getByText("delete-off")).toBeTruthy();
  });

  it("owner keeps create, edit and delete", () => {
    state.access = { isOwner: true, permissionKeys: [] };
    renderPage();
    expect(screen.getByRole("button", { name: /campaign/i })).toBeTruthy();
    expect(screen.getByText("edit-on")).toBeTruthy();
    expect(screen.getByText("delete-on")).toBeTruthy();
  });

  it("keeps creation and deep-linked editor hidden for an investor", () => {
    state.access = { isOwner: false, permissionKeys: ["advertising.view"] };
    state.promoId = "p1";
    state.promo = { id: "p1", title: "Promo" };
    renderPage("promo");
    expect(screen.queryByRole("button", { name: /create_promo/i })).toBeNull();
    expect(screen.queryByText("Promo editor open")).toBeNull();
  });

  it.each([
    [{ isOwner: false, permissionKeys: ["advertising.view"] }, "hypothesis read-only", 0],
    [{ isOwner: true, permissionKeys: [] }, "hypothesis edit,delete,exclude", 1],
  ])("gives hypothesis actions by right (%o)", (access, actions, createButtons) => {
    state.access = access;
    renderPage("hypotheses");
    expect(screen.getByText(actions)).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /hypothes/i })).toHaveLength(createButtons);
  });

  it("opens a deep-linked promo for an editor without granting creation", () => {
    state.access = { isOwner: false, permissionKeys: ["advertising.editAny"] };
    state.promoId = "p1";
    state.promo = { id: "p1", title: "Promo" };
    renderPage("promo");
    expect(screen.queryByRole("button", { name: /create_promo/i })).toBeNull();
    expect(screen.getByText("Promo editor open")).toBeTruthy();
  });
});
