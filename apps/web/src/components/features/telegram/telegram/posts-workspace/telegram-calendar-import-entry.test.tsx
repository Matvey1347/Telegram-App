import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { TelegramPostsPageClient } from "./telegram-posts-page-client";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  router: { replace: vi.fn(), push: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => navigation.router,
}));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => undefined,
  useI18n: () => ({
    t: (key: string) => key,
    ensureNamespaces: () => undefined,
    hasNamespaces: () => true,
  }),
}));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "UTC" }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/features/telegram/telegram/telegram-time-posts-control", () => ({
  TimePostsControl: () => null,
}));
vi.mock("@/components/features/telegram/telegram/reschedule-channel-posts-button", () => ({
  RescheduleChannelPostsButton: () => null,
}));
// The workspace owns the calendar window: it opens it when importMode is "calendar".
vi.mock("./telegram-post-workspace", () => ({
  TelegramPostWorkspace: ({ importMode }: { importMode: string | null }) => (
    <div>Workspace import mode: {importMode ?? "none"}</div>
  ),
}));
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { select: vi.fn(), managedPostsPage: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  navigation.params = new URLSearchParams();
  vi.mocked(telegramChannelsApi.select).mockResolvedValue([
    {
      id: "channel",
      title: "Channel",
      isActive: true,
      canPostMessages: true,
      publishingCapabilities: {
        source: null,
        captionLengthMax: 1024,
        messageLengthMax: 4096,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons: false,
        checkedAt: null,
        isFallback: true,
      },
    },
  ] as never);
});

it("opens the calendar import window from the posts header button", async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramPostsPageClient routeChannelId="channel" routePostView="ai-posting" />
    </QueryClientProvider>,
  );

  expect(await screen.findByText("Workspace import mode: none")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: /calendar/i }));
  expect(await screen.findByText("Workspace import mode: calendar")).toBeTruthy();
});
