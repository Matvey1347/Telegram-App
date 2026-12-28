import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderInRussian as render } from "@/test/render-with-i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { AiPostingChannelAnalysis } from "./ai-posting-channel-analysis";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api", () => ({ api: { post } }));

describe("AI Posting channel analysis", () => {
  it("previews the proposal and sends it to the settings editor only on request", async () => {
    const client = new QueryClient();
    const onUse = vi.fn();
    const configuration = { style: "Конкретный, спокойный голос" };
    post.mockResolvedValueOnce({ data: {
      schemaVersion: 2, configurationVersion: 12, configuration,
      findings: "Результат анализа",
      performanceExamples: { high: [{ messageId: "741", score24h: 1.27, engagementPer1k24h: 10 }], low: [] },
      coverage: {
        organicPosts: 59, excludedPosts: 4, scoredPosts: 50, sampledPosts: 19,
        visualExamples: 5, classifiedPosts: 14, firstPost: "2026-08-11", lastPost: "2026-09-05",
      },
    } });
    render(<QueryClientProvider client={client}>
      <AiPostingChannelAnalysis channelId="channel" version={12} dirty={false} onUse={onUse} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Детальный анализ канала" }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Запустить анализ" }));
    expect(await screen.findByText("Результат анализа")).toBeVisible();
    expect(screen.getByText(/#741 · 1.27× нормы/)).toBeInTheDocument();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Подставить в настройки" }));
    expect(onUse).toHaveBeenCalledWith(configuration);
  });

  it("requires saving pending edits before requesting paid analysis", () => {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}>
      <AiPostingChannelAnalysis channelId="channel" version={2} dirty onUse={vi.fn()} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Детальный анализ канала" }));
    expect(screen.getByRole("button", { name: "Запустить анализ" })).toBeDisabled();
  });

  it("shows the body loader with a disabled footer while analysing, without a Processing toast", async () => {
    let resolve!: (value: unknown) => void;
    post.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    render(<QueryClientProvider client={new QueryClient()}>
      <AiPostingChannelAnalysis channelId="channel" version={1} dirty={false} onUse={vi.fn()} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Детальный анализ канала" }));
    fireEvent.click(screen.getByRole("button", { name: "Запустить анализ" }));
    const loader = await screen.findByRole("status", { name: "Выполняется" });
    expect(loader).toHaveAttribute("data-modal-loader", "true");
    expect(screen.getByRole("button", { name: "Запустить анализ" })).toBeDisabled();
    expect(screen.queryByText("Анализируем…")).toBeNull();
    resolve({ data: {
      schemaVersion: 2, configurationVersion: 1, configuration: {}, findings: "Готово",
      performanceExamples: { high: [], low: [] },
      coverage: { organicPosts: 1, excludedPosts: 0, scoredPosts: 0, sampledPosts: 1, visualExamples: 0, classifiedPosts: 0, firstPost: "2026-08-11", lastPost: "2026-09-05" },
    } });
    expect(await screen.findByText("Готово")).toBeVisible();
    expect(document.querySelector("[data-modal-loader]")).toBeNull();
    expect(screen.getByRole("button", { name: "Обновить анализ" })).toBeEnabled();
  });

  it("keeps the dialog open without a loader when the analysis fails", async () => {
    post.mockRejectedValueOnce({ response: { data: { message: "AI_POSTING_CHANNEL_HISTORY_EMPTY" } } });
    render(<QueryClientProvider client={new QueryClient()}>
      <AiPostingChannelAnalysis channelId="channel" version={1} dirty={false} onUse={vi.fn()} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Детальный анализ канала" }));
    fireEvent.click(screen.getByRole("button", { name: "Запустить анализ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("В истории канала пока нет");
    await waitFor(() => expect(screen.queryByRole("status", { name: "Выполняется" })).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Запустить анализ" })).toBeEnabled();
  });
});
