import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import "@/components/ui/v2/dialog-test";
import { telegramChannelNetworksApi, telegramChannelsApi } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { mutualPromotionFoldersApi } from "@/lib/features/growth/mutual-promotion-folders-api";
import { renderWithI18n } from "@/test/render-with-i18n";
import { CrossPromotionPlansPage } from "../../cross-promotion-plans-page";

const address = vi.hoisted(() => ({ search: "", design: "v2" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(address.search),
  usePathname: () => "/ad-campaigns",
  useRouter: () => ({ replace: (url: string) => { address.search = url.split("?")[1] ?? ""; }, push: vi.fn() }),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/components/layout/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/layout/v2/section-tabs", async (original) => ({ ...await original<object>(), useIsV2: () => address.design === "v2" }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }) }));
vi.mock("../../use-cross-promotion-schedule-job", () => ({
  useCrossPromotionScheduleJob: () => vi.fn(), useCrossPromotionResumeJob: () => vi.fn(), useCrossPromotionRescheduleJob: () => vi.fn(), useCrossPromotionPublishNowJob: () => vi.fn(), useCrossPromotionPublishPublicationNowJob: () => vi.fn(), useCrossPromotionRemovalJob: () => vi.fn(),
  useCrossPromotionUpdatePublicationsJob: () => vi.fn(),
}));
vi.mock("../../cross-promotion-plan-modal", () => ({
  CrossPromotionPlanModal: ({ open, kind, onKind, initialDraftId, slot }: { open: boolean; kind: string; onKind?: (kind: string) => void; initialDraftId?: string | null; slot?: object | null }) =>
    open ? <div data-testid="window" data-kind={kind} data-draft={String(initialDraftId)} data-slot={JSON.stringify(slot)}><button onClick={() => onKind?.("FOLDER")}>To folder</button></div> : null,
}));
vi.mock("../mutual-promotion-folder-modals", () => ({
  MutualPromotionFolderModals: ({ onKind }: { onKind?: (kind: string) => void }) => <button onClick={() => onKind?.("OWN_CHANNELS")}>Folder to own</button>,
}));

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(crossPromotionPlansApi, "listAll").mockResolvedValue([]);
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
  vi.spyOn(telegramChannelNetworksApi, "listOptions").mockResolvedValue([]);
  vi.spyOn(mutualPromotionFoldersApi, "list").mockResolvedValue({ items: [], statusCounts: {}, pagination: { hasNextPage: false } } as never);
});
const show = (search: string, design = "v2") => {
  Object.assign(address, { search, design });
  renderWithI18n(<QueryClientProvider client={new QueryClient()}><CrossPromotionPlansPage kind="DIRECT_MUTUAL" sectionTabs={null} /></QueryClientProvider>);
};

it("opens the own-channels tab from the address and switches types inside the window", async () => {
  const user = userEvent.setup();
  show("section=mutual-promotion&create-new=own-channels");
  expect(await screen.findByTestId("window")).toHaveAttribute("data-kind", "OWN_CHANNELS");
  // Undefined, not null: the window offers unfinished drafts itself.
  expect(screen.getByTestId("window")).toHaveAttribute("data-draft", "undefined");
  expect(address.search).toBe("section=mutual-promotion");
  await user.click(screen.getByRole("button", { name: "To folder" }));
  await user.click(await screen.findByRole("button", { name: "Folder to own" }));
  await waitFor(() => expect(screen.getByTestId("window")).toHaveAttribute("data-kind", "OWN_CHANNELS"));
  expect(screen.queryByRole("button", { name: "Folder to own" })).toBeNull();
});

it("hands the chosen channel and time to the v2 window", async () => {
  show("section=mutual-promotion&create-new=mutual-promotion&create-channel=c1&create-at=2026-12-25T09%3A00%3A00.000Z");
  expect(await screen.findByTestId("window")).toHaveAttribute("data-slot", JSON.stringify({ channelId: "c1", at: "2026-12-25T09:00:00.000Z" }));
  expect(address.search).toBe("section=mutual-promotion");
});

// Own channels from the "+" menu skip this question in the classic design too: cross-promotion-plans-page.test.tsx.
it("still asks for the type first in the classic design", async () => {
  show("section=mutual-promotion&create-new=mutual-promotion", "classic");
  expect(await screen.findByRole("button", { name: "Mutual promotion" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByTestId("window")).toBeNull();
});
