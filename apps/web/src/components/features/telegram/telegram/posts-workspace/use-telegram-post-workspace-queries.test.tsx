import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi, workspaceMembersApi } from "@/lib/api";
import { useTelegramPostWorkspaceQueries } from "./use-telegram-post-workspace-queries";

vi.mock("@/lib/api", () => ({
  telegramChannelsApi: {
    customEmojiPacks: vi.fn(async () => ({ packs: [] })),
    managedPostsPage: vi.fn(async () => ({ items: [] })),
    postGroupSummaries: vi.fn(async () => []),
  },
  telegramAdSalesApi: {},
  workspaceMembersApi: { select: vi.fn(async () => []) },
}));
vi.mock("@/components/features/telegram/telegram/use-managed-post-deep-link", () => ({
  useManagedPostDeepLink: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@/components/features/telegram/telegram/managed-post-page", () => ({
  useManagedPostPageItems: () => [],
}));

beforeEach(() => vi.clearAllMocks());

it("loads emoji packs only when the editor or pack window needs them", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const input = {
    channelId: "channel", workspaceTimezone: "UTC", workspaceView: "posts",
    postView: "editor", queryClient, customEmojiPacksOpen: false, editing: null,
    calendarMonth: new Date("2026-12-01T00:00:00Z"), showAdSalesOverlay: false,
    text: "Plain post", buttonRows: [],
  } as unknown as Parameters<typeof useTelegramPostWorkspaceQueries>[0] & {
    text: string; buttonRows: { text: string; url: string; style: "default"; iconCustomEmojiId: string }[][];
  };
  const { rerender } = renderHook((props) => useTelegramPostWorkspaceQueries(props), {
    initialProps: input,
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(workspaceMembersApi.select).toHaveBeenCalled());
  expect(telegramChannelsApi.customEmojiPacks).not.toHaveBeenCalled();
  rerender({ ...input, text: "![⭐](tg://emoji?id=123)" });
  await waitFor(() => expect(telegramChannelsApi.customEmojiPacks).toHaveBeenCalledTimes(1));
});

it("loads packs when the pack window opens without premium emoji", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const input = {
    channelId: "channel", workspaceTimezone: "UTC", workspaceView: "posts", postView: "editor",
    queryClient, customEmojiPacksOpen: true, editing: null, calendarMonth: new Date(),
    showAdSalesOverlay: false, text: "Plain post", buttonRows: [],
  } as unknown as Parameters<typeof useTelegramPostWorkspaceQueries>[0];
  renderHook(() => useTelegramPostWorkspaceQueries(input), {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(telegramChannelsApi.customEmojiPacks).toHaveBeenCalledTimes(1));
});

it("loads packs for a premium button icon with plain text", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const input = {
    channelId: "channel", workspaceTimezone: "UTC", workspaceView: "posts", postView: "editor",
    queryClient, customEmojiPacksOpen: false, editing: null, calendarMonth: new Date(),
    showAdSalesOverlay: false, text: "Plain post",
    buttonRows: [[{ text: "Link", url: "https://example.com", style: "default", iconCustomEmojiId: "123" }]],
  } as unknown as Parameters<typeof useTelegramPostWorkspaceQueries>[0];
  renderHook(() => useTelegramPostWorkspaceQueries(input), {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  await waitFor(() => expect(telegramChannelsApi.customEmojiPacks).toHaveBeenCalledTimes(1));
});
