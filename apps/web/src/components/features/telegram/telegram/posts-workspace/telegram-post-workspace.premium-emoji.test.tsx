import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/http/api-client";
import { ToastProvider } from "@/providers/toast-provider";
import { renderWithI18n } from "@/test/render-with-i18n";
import { TelegramPostWorkspace } from "./telegram-post-workspace";

vi.mock("@/providers/workspace-jobs-provider", () => ({
  useWorkspaceJobs: () => ({ track: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/telegram-posts/channel/editor",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const packsUrl = "/telegram-custom-emoji-packs";
const packs = [{
  id: "pack", shortName: "team", title: "Team", telegramLink: "https://t.me/addemoji/team",
  emojis: [{
    id: "emoji", documentId: "123", alt: "⭐", kind: "STATIC", mimeType: "image/webp", isFree: true,
    needsRepainting: false, position: 0, assetUrl: "https://cdn.test/star.webp", renderAssetUrl: null,
  }],
}];
const user = { id: "user", name: "Member", email: "member@example.test", editorShortcuts: {} };
const member = { id: "member", role: "OWNER", user };
const originalAdapter = api.defaults.adapter;
let requested: string[];

/** Opens a saved post by its link; only the HTTP boundary is replaced. */
function openPost(content: { text: string; buttonRows?: object[][] }) {
  const post = {
    id: "post", workspaceId: "workspace", telegramChannelId: "channel", origin: "SYSTEM", status: "DRAFT",
    title: "Post", assignedMemberId: member.id, assignedMember: member, imageUrls: [], mediaItems: [],
    buttonRows: [], telegramScheduledMessageIds: [], telegramMessageIds: [], telegramMessageUrls: [],
    telegramRemoteStatus: "NONE", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
    ...content,
  };
  api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const url = config.url ?? "";
    requested.push(url);
    const data = url === packsUrl ? { packs }
      : url === "/auth/me" ? { user }
      : url.endsWith("/managed-posts/post") ? post
      : url.includes("/managed-posts") ? { items: [post], editorialPairs: [] }
      : [];
    return { data, status: 200, statusText: "OK", headers: {}, config };
  };
  renderWithI18n(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <TelegramPostWorkspace
          channelId="channel" channelTitle="Channel" channelTimePosts={[]} workspaceTimezone="UTC"
          newPostToken={0} importMode={null} onImportModeChange={vi.fn()} initialPostId="post"
          initialPostView="editor" channels={[]} onRequestNewPost={vi.fn()} onPostSelect={vi.fn()}
        />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const previewBubble = () => document.querySelector(".telegram-message-bubble");

beforeEach(() => { requested = []; });
afterEach(() => { api.defaults.adapter = originalAdapter; });

it("shows the premium emoji of an opened post without opening the pack window", async () => {
  openPost({ text: "![⭐](tg://emoji?id=123) News" });
  await waitFor(() => expect(previewBubble()?.querySelector(".tg-custom-emoji > img"))
    .toHaveAttribute("src", "https://cdn.test/star.webp"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows the premium icon of an inline button when the text has no premium emoji", async () => {
  openPost({
    text: "Plain news",
    buttonRows: [[{ text: "Open", url: "https://example.test", style: "default", iconCustomEmojiId: "123" }]],
  });
  await waitFor(() => expect(screen.getByTestId("telegram-inline-keyboard-preview").querySelector("img"))
    .toHaveAttribute("src", "https://cdn.test/star.webp"));
});

it("does not request emoji packs for a post without premium emoji", async () => {
  openPost({ text: "Plain news ⭐" });
  await waitFor(() => expect(previewBubble()).toHaveTextContent("Plain news ⭐"));
  await waitFor(() => expect(requested).toContain("/telegram-channels/channel/managed-posts/post"));
  expect(requested).not.toContain(packsUrl);
});
