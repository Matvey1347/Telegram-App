import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { useAiPostingPage } from "./use-ai-posting-page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api", () => ({
  api: { get: mocks.get, put: mocks.put },
  telegramChannelsApi: { customEmojiPacks: vi.fn().mockResolvedValue({ packs: [] }) },
}));

describe("useAiPostingPage", () => {
  it("saves a picture rule without saving the other unsaved edits", async () => {
    const configuration = { audience: "Readers", ending: "", hashtags: "disabled", mediaPreferences: [], lengths: [] };
    mocks.get.mockResolvedValue({ data: { configuration, configurationVersion: 2 } });
    mocks.put.mockResolvedValue({ data: {} });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useAiPostingPage({ channelId: "channel-1", channelTitle: "Channel" }), {
      wrapper: ({ children }: PropsWithChildren) => (
        <TestI18nProvider><QueryClientProvider client={client}>{children}</QueryClientProvider></TestI18nProvider>
      ),
    });
    await waitFor(() => expect(result.current.settings.data).toBeDefined());
    act(() => result.current.patch({ audience: "Unsaved" }));
    await act(() => result.current.rememberImageRule("No charts"));

    const sent = mocks.put.mock.calls[0][1].configuration;
    expect(sent.audience).toBe("Readers");
    expect(JSON.stringify(sent)).toContain("No charts");
    expect(result.current.config.audience).toBe("Unsaved");
    expect(JSON.stringify(result.current.config)).toContain("No charts");
  });
});
