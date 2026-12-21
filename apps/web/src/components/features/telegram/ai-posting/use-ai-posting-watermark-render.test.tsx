import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprintAiPostingSource, useAiPostingWatermarkRender } from "./use-ai-posting-watermark-render";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({ api: { post } }));

const settings = { enabled: true, size: 12, opacity: 100, x: 100, y: 100, glass: true };
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);

describe("useAiPostingWatermarkRender", () => {
  beforeEach(() => {
    post.mockReset();
    post.mockImplementation(async (_url: string, body: { index: number }) => ({ data: { imageUrl: `data:render-${body.index}-${post.mock.calls.length}` } }));
  });

  it("renders with the current settings and drops the render as soon as the preview is inactive", async () => {
    const { result, rerender } = renderHook(
      (props: { active: boolean }) =>
        useAiPostingWatermarkRender({ channelId: "c", runId: "r", index: 0, sourceKey: "photo-1", delayMs: 0, settings, ...props }),
      { wrapper, initialProps: { active: true } },
    );
    await waitFor(() => expect(result.current.renderedUrl).toMatch(/^data:render-0/));
    expect(post).toHaveBeenCalledWith("/telegram-channels/c/ai-posting/test-runs/r/watermark-preview", expect.objectContaining({ index: 0, enabled: true, glass: true }));
    rerender({ active: false });
    expect(result.current.renderedUrl).toBeNull();
  });

  it("sends the look of the badge and renders again when it changes", async () => {
    const { result, rerender } = renderHook(
      (props: { look: string }) =>
        useAiPostingWatermarkRender({ channelId: "c", runId: "r", index: 0, active: true, sourceKey: "photo-1", delayMs: 0, settings: { ...settings, ...props } }),
      { wrapper, initialProps: { look: "auto" } },
    );
    await waitFor(() => expect(result.current.renderedUrl).not.toBeNull());
    rerender({ look: "light" });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ look: "light" }));
  });

  it("never shows the render of another photo: a new source key renders again and starts empty", async () => {
    const { result, rerender } = renderHook(
      (props: { sourceKey: string }) =>
        useAiPostingWatermarkRender({ channelId: "c", runId: "r", index: 0, active: true, delayMs: 0, settings, ...props }),
      { wrapper, initialProps: { sourceKey: "photo-1" } },
    );
    await waitFor(() => expect(result.current.renderedUrl).not.toBeNull());
    const first = result.current.renderedUrl;
    rerender({ sourceKey: "photo-2" });
    expect(result.current.renderedUrl).toBeNull();
    await waitFor(() => expect(result.current.renderedUrl).not.toBeNull());
    expect(result.current.renderedUrl).not.toBe(first);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("fingerprints a whole avatar so avatars that share a length and a tail never collide", () => {
    const first = `data:image/jpeg;base64,${"A".repeat(500)}${"B".repeat(100)}`;
    const second = `data:image/jpeg;base64,${"C".repeat(500)}${"B".repeat(100)}`;
    expect(fingerprintAiPostingSource(first)).not.toBe(fingerprintAiPostingSource(second));
    expect(fingerprintAiPostingSource(first)).toBe(fingerprintAiPostingSource(first));
  });
});
