import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { Button, PageHeader } from "@/components/ui/primitives";
import { LegacyCreativeLinkRedirect } from "@/components/features/workspace/creatives/legacy-creative-link-redirect";
import { AdsHeaderActions } from "./ads-header-actions";
import { workspaceCreativesApi } from "@/lib/features/workspace/workspace-creatives-api";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ locale: "en" }),
  useOptionalI18n: () => null,
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ pushToast: vi.fn() }),
}));
vi.mock("@/providers/app-shell-workspace", () => ({
  useAppShellWorkspace: () => ({ workspaceId: "studio", availableWorkspaces: [{ id: "studio" }], onSwitchWorkspace: vi.fn() }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
  window.history.replaceState(null, "", "/");
});

it("keeps the promo create action without the encyclopedia", async () => {
  const create = vi.fn();

  render(<PageHeader title="Promo creatives" action={
    <AdsHeaderActions><Button onClick={create}>Create promo</Button></AdsHeaderActions>
  } />);

  expect(screen.queryByRole("button", { name: "Creative encyclopedia" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Create promo" }));
  expect(create).toHaveBeenCalledOnce();
});

it("forwards older copied links to Promo while preserving the creative and workspace", () => {
  window.history.replaceState(null, "", "/#creative=example&workspace=studio");
  render(<LegacyCreativeLinkRedirect />);
  expect(replace).toHaveBeenCalledWith(
    "/ad-campaigns?section=promo#creative=example&workspace=studio",
  );
});

it("opens an old creative link without showing the encyclopedia", async () => {
  window.history.replaceState(null, "", "/ad-campaigns?section=promo#creative=example&workspace=studio");
  const get = vi.spyOn(workspaceCreativesApi, "get").mockResolvedValue({
    id: "example", title: "Saved creative", section: "attempt", target: null,
    text: "Creative text", sourceUrl: null, attachment: null, comments: [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AdsHeaderActions><button>Create promo</button></AdsHeaderActions></QueryClientProvider>);
  expect(await screen.findByText("Saved creative")).toBeVisible();
  expect(screen.getByText("Creative text")).toBeVisible();
  expect(get).toHaveBeenCalledWith("studio", "example", expect.any(AbortSignal));
  expect(screen.queryByRole("button", { name: "Creative encyclopedia" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /close/i }));
  expect(window.location.hash).toBe("");
});

it("does not fetch a linked creative from a different workspace", async () => {
  window.history.replaceState(null, "", "/ad-campaigns?section=promo#creative=example&workspace=other");
  const get = vi.spyOn(workspaceCreativesApi, "get");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AdsHeaderActions><button>Create promo</button></AdsHeaderActions></QueryClientProvider>);
  expect(await screen.findByText(/different workspace/i)).toBeVisible();
  expect(get).not.toHaveBeenCalled();
});
