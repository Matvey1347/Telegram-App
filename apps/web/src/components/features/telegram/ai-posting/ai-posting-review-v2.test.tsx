import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { ToastProvider } from "@/providers/toast-provider";
import { RussianI18nProvider } from "@/test/render-with-i18n";
import { AiPostingSettingsTabs } from "./ai-posting-settings-tabs";
import { AiPostingTestRunCard } from "./ai-posting-test-run-card";
import type { TestRun } from "./ai-posting-test-console-model";

const { sent } = vi.hoisted(() => ({ sent: vi.fn() }));
type Draft = { text: string; imageUrls: string[] };
vi.mock("@/components/features/telegram/telegram/telegram-post-send-to-bot-button", () => ({
  TelegramPostSendToBotButton: ({ draft, prepareDraft, disabled }: {
    draft: Draft; prepareDraft?: () => Promise<Draft>; disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={async () => sent(prepareDraft ? await prepareDraft() : draft)}>
      Отправить в бота
    </button>
  ),
}));
vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({
  TelegramPostPreview: ({ fitContent, onTextChange }: { fitContent?: boolean; onTextChange?: unknown }) => (
    <div data-testid="preview" data-fit={String(Boolean(fitContent))} data-editable={String(Boolean(onTextChange))} />
  ),
}));

const run = (mediaReadiness: "READY" | "FAILED" | "MISSING" = "FAILED"): TestRun => ({
  id: "run-1", status: "PARTIAL", createdAt: "2026-01-01T00:00:00Z", requestedCount: 1, failures: [],
  publications: [{
    title: "Title", text: "Short", topic: "Idea topic", category: "news", status: "PENDING",
    mediaReadiness, imageUrl: mediaReadiness === "READY" ? "https://img.test/post.jpg" : null, operations: [], costs: { planning: "0", text: "0", image: "0", review: "0" },
    mediaPreference: { id: "p", name: "Photo" },
    editorialMetadata: { rubric: { name: "Quotes" }, length: { name: "Tiny" } },
  }],
} as unknown as TestRun);

function renderCard(design: "v2" | "classic", value = run()) {
  return render(
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><RussianI18nProvider>
      <QueryClientProvider client={new QueryClient()}><ToastProvider>
        <AiPostingTestRunCard
          run={value} channelId="channel-1" channelTitle="Channel"
          watermarkPreview={{ enabled: true, size: 10, opacity: 1, x: 0, y: 0 } as never} edits={{}} textFeedback={{}} imageFeedback={{}} ruleFeedback=""
          suggestPending={false} confirmPending={false} retryPending={false} actionPending={false}
          isSaved={() => false} hasUnsavedText={() => false} onTextChange={vi.fn()} onTextFeedbackChange={vi.fn()}
          onImageFeedbackChange={vi.fn()} onAction={vi.fn()} onRegenerateFailure={vi.fn()}
          onRuleFeedbackChange={vi.fn()} onSuggestRule={vi.fn()} onConfirmSuggestion={vi.fn()}
        />
      </ToastProvider></QueryClientProvider>
    </RussianI18nProvider></AppearanceProvider>,
  );
}

const removed = [
  "Одобрить", "Написать правки", "Сохранить текст", "Сохранить черновик", "Повторить создание медиа",
];

describe("AI Posting review in the new design", () => {
  beforeEach(() => sent.mockClear());

  it("keeps only the character count, the error, the costs and the bot button", () => {
    const { container } = renderCard("v2");

    for (const name of removed) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    for (const text of [/Идея:/, /Рубрика:/, /Длина:/, /Предпочтение:/, /Итого за запуск/, /Для одобрения/]) {
      expect(container).not.toHaveTextContent(text);
    }
    expect(screen.getByText("5 символов в публикации")).toBeInTheDocument();
    expect(screen.getByText(/Не удалось подготовить медиа/)).toBeInTheDocument();
    expect(screen.getByText("Модели и расходы")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отправить в бота" })).toBeInTheDocument();
  });

  it.each(["AI_POSTING_IMAGE_REFERENCE_UNAVAILABLE", "AI_POSTING_IMAGE_AVATAR_UNAVAILABLE", "AI_POSTING_IMAGE_DUPLICATE", "AI_POSTING_IMAGE_STORAGE_UPLOAD_FAILED", "AI_BUDGET_RATE_LIMITED"])("does not suggest media retry for %s in v2", (code) => {
    const value = run();
    value.publications[0].mediaFailureCode = code;
    const { container } = renderCard("v2", value);
    expect(container).not.toHaveTextContent(/повторите|создайте новое медиа/i);
    expect(container).toHaveTextContent("В бота уйдёт только текст");
  });

  it("does not offer media preparation in the v2 partial-run badge", () => {
    const value = run();
    value.failures = [{ code: "AI_POSTING_IMAGE_SEARCH_EXHAUSTED" }] as TestRun["failures"];
    const { container } = renderCard("v2", value);
    expect(container).not.toHaveTextContent("Медиа требует повторной подготовки");
  });

  it("fits the preview to the post and does not let edit a text it cannot save", () => {
    renderCard("v2");

    expect(screen.getByTestId("preview")).toHaveAttribute("data-fit", "true");
    expect(screen.getByTestId("preview")).toHaveAttribute("data-editable", "false");
  });

  it("shows no error when the media is ready", () => {
    renderCard("v2", run("READY"));

    expect(screen.queryByText(/Не удалось подготовить/)).not.toBeInTheDocument();
  });

  it.each(["FAILED", "MISSING"] as const)("sends the text alone when the media is %s", async (state) => {
    renderCard("v2", run(state));

    expect(screen.getByText(/В бота уйдёт только текст/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Отправить в бота" }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith(expect.objectContaining({ text: "Short", imageUrls: [] })));
  });

  it("sends the stored image of an old post that has no original without the watermark", async () => {
    renderCard("v2", run("READY"));

    fireEvent.click(screen.getByRole("button", { name: "Отправить в бота" }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrls: ["https://img.test/post.jpg"] }),
    ));
  });

  it("keeps the classic bot button blocked without media", () => {
    renderCard("classic");

    expect(screen.getByRole("button", { name: "Отправить в бота" })).toBeDisabled();
  });

  it("leaves the classic design as it was", () => {
    const { container } = renderCard("classic");

    for (const name of removed) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(container).toHaveTextContent("Идея: Idea topic");
    expect(container).toHaveTextContent("Итого за запуск");
    expect(screen.getByTestId("preview")).toHaveAttribute("data-fit", "false");
  });

  it.each([["v2", 4], ["classic", 5]] as const)("%s shows %i settings tabs", (design, count) => {
    render(
      <AppearanceProvider initialAppearance={{ design, theme: "light" }}><RussianI18nProvider>
        <AiPostingSettingsTabs value="autopilot" onChange={vi.fn()} />
      </RussianI18nProvider></AppearanceProvider>,
    );

    expect(screen.getAllByRole("link")).toHaveLength(count);
  });
});
