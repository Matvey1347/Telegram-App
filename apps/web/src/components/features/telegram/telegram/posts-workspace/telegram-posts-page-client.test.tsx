import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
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
vi.mock("@/components/features/telegram/telegram/telegram-posts-header-workflows", () => ({
  TelegramPostsHeaderWorkflows: () => null,
}));
vi.mock("./telegram-post-workspace", () => ({
  TelegramPostWorkspace: () => <div>Manual AI Posting</div>,
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { select: vi.fn(), managedPostsPage: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(telegramChannelsApi.select).mockResolvedValue([{ id: "channel", title: "Channel" }] as never);
  vi.mocked(telegramChannelsApi.managedPostsPage).mockResolvedValue({
    items: [{ id: "draft-26", title: "Draft from this report" }],
  } as never);
});

function openPosts(query: string, channelId = "channel") {
  navigation.params = new URLSearchParams(query);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TelegramPostsPageClient routeChannelId={channelId} routePostView="ai-posting" />
    </QueryClientProvider>,
  );
}

it("opens the report's draft list and links directly to the draft editor", async () => {
  openPosts("autopilotRunId=report-1");
  const draft = await screen.findByRole("link", { name: "Draft from this report" });
  expect(draft.getAttribute("href")).toBe("/telegram-posts/channel/editor?postId=draft-26");
  expect(telegramChannelsApi.managedPostsPage).toHaveBeenCalledWith(
    "channel", { autopilotRunId: "report-1", all: true },
  );
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
});

it("shows an unavailable report without redirecting to a different channel", async () => {
  openPosts("autopilotRunId=report-1", "other-channel");
  await screen.findByText("telegram.posts.autopilotReport.unavailable");
  expect(navigation.router.replace).not.toHaveBeenCalled();
  expect(telegramChannelsApi.managedPostsPage).not.toHaveBeenCalled();
});

it("shows an unavailable state if all of the report's drafts have left stock", async () => {
  vi.mocked(telegramChannelsApi.managedPostsPage).mockResolvedValue({ items: [] } as never);
  openPosts("autopilotRunId=report-1");
  await screen.findByText("telegram.posts.autopilotReport.unavailable");
  expect(screen.queryByText("Manual AI Posting")).toBeNull();
});

it("opens the regular AI Posting workspace without a report ID", async () => {
  openPosts("");
  await screen.findByText("Manual AI Posting");
  expect(telegramChannelsApi.managedPostsPage).not.toHaveBeenCalled();
});
