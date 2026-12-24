import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { AiPostingPage } from "../ai-posting-page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: "v2" } }),
}));
vi.mock("@/lib/api", () => ({
  api: { get: mocks.get, put: mocks.put, post: mocks.post },
  iconsApi: { list: vi.fn().mockResolvedValue([]), get: vi.fn().mockResolvedValue(null) },
  telegramContentHypothesesApi: { list: vi.fn().mockResolvedValue([]) },
  telegramChannelsApi: {
    postGroupSummaries: vi.fn().mockResolvedValue([]),
    customEmojiPacks: vi.fn().mockResolvedValue({ packs: [] }),
    resolveCustomEmojiDocuments: vi.fn().mockResolvedValue({ packs: [] }),
  },
}));
vi.mock("@/providers/toast-provider", () => {
  const operation = () => ({ update: vi.fn(), succeed: vi.fn(), fail: vi.fn(), dismiss: vi.fn() });
  return {
    useOperationFeedback: () => ({ start: vi.fn(operation), dismiss: vi.fn() }),
    useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn(operation), dismissOperation: vi.fn() }),
  };
});
vi.mock("../../telegram/managed-posts-import-source", () => ({ ManagedPostsImportSource: () => null }));

const settings = {
  configuration: {
    language: "",
    topic: "Practical guidance",
    audience: "Readers",
    historyMode: "all",
    historyFrom: "",
    variedLength: true,
    emojiPolicy: "contextual",
    ending: "",
    hashtags: "disabled",
    imageMode: "ai",
    mediaPreferences: [],
    spheres: [],
    rubrics: [],
    lengths: [],
    imageAvoidances: [],
    useChannelAvatarInMedia: false,
  },
  mode: "TEST",
  draftExpirationDays: 30,
  configured: true,
  detectedLanguage: "uk",
};

const completedRun = {
  id: "run-1",
  version: 1,
  status: "COMPLETED",
  settingsVersion: 1,
  createdAt: "2026-01-01T00:00:00.000Z",
  publications: ["First publication", "Second publication"].map((text) => ({
    topic: text,
    title: text,
    text,
    imageUrl: null,
    imageSourceId: null,
    savedPostId: null,
    status: "SAVED_DRAFT",
    rejectionReason: null,
    format: "standard",
    category: "general",
    costs: {},
    operations: [],
  })),
  failures: [],
  feedback: [],
};

const draft = { topic: "Morning", title: "Morning", text: "Draft body", reviewQueue: true, status: "PENDING" };

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <TestI18nProvider>
      <QueryClientProvider client={client}>
        <AiPostingPage channelId="channel-1" channelTitle="Channel" />
      </QueryClientProvider>
    </TestI18nProvider>,
  );
}
const serve = (mode: string) => mocks.get.mockImplementation(async (url?: string) => ({
  data: url?.includes("/test-runs")
    ? mode === "REVIEW" ? [{ id: "run-1", version: 4, createdAt: "2026-01-01T00:00:00.000Z", publications: [{ ...draft, format: "standard", category: "general", costs: {}, operations: [] }], status: "COMPLETED", settingsVersion: 1, failures: [], feedback: [] }] : []
    : url?.includes("/autopilot")
      ? { enabled: false, weeklySlotsMin: 0, weeklySlotsMax: 0, readyDrafts: 0, targetReadyDrafts: 0, history: [] }
      : { ...settings, mode, configurationVersion: 2 },
}));
const openRow = async (name: RegExp) => {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.getByRole("dialog");
};

describe("AiPostingPage in the v2 design", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(window.history.state, "", "/telegram-posts");
    serve("TEST");
    mocks.put.mockResolvedValue({ data: {} });
    mocks.post.mockResolvedValue({ data: { version: 5 } });
  });

  it("shows the settings groups as rows that open the classic fields", async () => {
    renderPage();
    const idea = await openRow(/^О чём канал/);
    expect(within(idea).getByDisplayValue("Readers")).toBeInTheDocument();
    expect(within(idea).getByDisplayValue("Practical guidance")).toBeInTheDocument();
    expect(within(idea).getByRole("button", { name: "Сохранить настройки" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });

    const writing = await openRow(/^Как писать/);
    for (const label of ["Редакционный стиль канала", "Использование истории публикаций", "Эмодзи в публикациях", "Постоянная концовка", "Хэштеги"])
      expect(within(writing).getByText(label)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    const media = await openRow(/^Картинки/);
    expect(within(media).getByText("Общий визуальный стиль канала")).toBeInTheDocument();
    expect(within(media).getByText("Чередовать формы изображений")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    for (const name of [/^Автопилот/, /^Перенос настроек/]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it("saves the same configuration the classic page saves", async () => {
    renderPage();
    const idea = await openRow(/^О чём канал/);
    fireEvent.change(within(idea).getByDisplayValue("Readers"), { target: { value: "New readers" } });
    fireEvent.click(within(idea).getByRole("button", { name: "Сохранить настройки" }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith("/telegram-channels/channel-1/ai-posting", {
      configuration: { ...settings.configuration, audience: "New readers" },
      expectedConfigurationVersion: 2,
    }));
  });

  it("closes only the upper window on Escape", async () => {
    renderPage();
    const writing = await openRow(/^Как писать/);
    fireEvent.click(within(writing).getByRole("button", { name: /Настроить концовку/ }));
    expect(screen.getByRole("dialog", { name: "Редактор концовки" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Редактор концовки" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Как писать" })).toBeInTheDocument();
  });

  it("approves a waiting draft", async () => {
    serve("REVIEW");
    renderPage();
    const window_ = await openRow(/Morning/);
    fireEvent.click(within(window_).getByRole("button", { name: "Одобрить" }));
    const url = "/telegram-channels/channel-1/ai-posting/test-runs/run-1/review";
    await waitFor(() => expect(mocks.post.mock.calls).toEqual([
      [url, { index: 0, expectedVersion: 4, action: "approve", value: undefined }],
      [url, { index: 0, expectedVersion: 5, action: "save", value: undefined }],
    ]));
  });

  it("rejects a waiting draft only with a reason", async () => {
    serve("REVIEW");
    renderPage();
    const window_ = await openRow(/Morning/);
    const reject = within(window_).getByRole("button", { name: "Отклонить" });
    expect(reject).toBeDisabled();
    fireEvent.change(within(window_).getByRole("textbox", { name: "Причина отклонения" }), { target: { value: "Off topic" } });
    fireEvent.click(reject);
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(
      "/telegram-channels/channel-1/ai-posting/test-runs/run-1/review",
      { index: 0, expectedVersion: 4, action: "reject", value: "Off topic" },
    ));
  });
});
