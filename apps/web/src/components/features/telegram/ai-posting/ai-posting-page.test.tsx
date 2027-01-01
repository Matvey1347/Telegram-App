import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TelegramPublishingCapabilities } from "@telegram-system/shared";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RussianI18nProvider, TestI18nProvider } from "@/test/render-with-i18n";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { TelegramPostsViewNavigation } from "../telegram/telegram-posts-workspace-navigation";
import { AiPostingPage } from "./ai-posting-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  resolveCustomEmojiDocuments: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/lib/api", () => ({
  api: { get: mocks.get, put: mocks.put, post: mocks.post },
  iconsApi: {
    list: vi.fn().mockResolvedValue([]),
    get: vi.fn().mockResolvedValue(null),
  },
  telegramContentHypothesesApi: { list: vi.fn().mockResolvedValue([]) },
  telegramChannelsApi: {
    postGroupSummaries: vi.fn().mockResolvedValue([]),
    customEmojiPacks: vi.fn().mockResolvedValue({ packs: [] }),
    resolveCustomEmojiDocuments: mocks.resolveCustomEmojiDocuments,
  },
}));
vi.mock("@/providers/toast-provider", () => ({
  useOperationFeedback: () => ({
    start: vi.fn(() => ({
      update: vi.fn(),
      succeed: vi.fn(),
      fail: vi.fn(),
      dismiss: vi.fn(),
    })),
    dismiss: vi.fn(),
  }),
  useAppToast: () => ({
    pushToast: vi.fn(),
    startOperation: vi.fn(() => ({
      update: vi.fn(),
      succeed: vi.fn(),
      fail: vi.fn(),
      dismiss: vi.fn(),
    })),
    dismissOperation: vi.fn(),
  }),
}));
vi.mock("../telegram/managed-posts-import-source", () => ({
  ManagedPostsImportSource: ({ onContent }: { onContent: (value: string) => void }) => (
    <textarea data-testid="managed-posts-import-source" onChange={(event) => onContent(event.target.value)} />
  ),
}));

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

function renderPage(withNavigation = false, channelTitle = "Channel", design: "classic" | "v2" = "classic", LanguageProvider = RussianI18nProvider, publishingCapabilities?: TelegramPublishingCapabilities) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <AppearanceProvider initialAppearance={{ design, theme: "light" }}><LanguageProvider>
      <QueryClientProvider client={client}>
        <AiPostingPage
          channelId="channel-1"
          channelTitle={channelTitle}
          publishingCapabilities={publishingCapabilities}
          viewNavigation={withNavigation ? <TelegramPostsViewNavigation
            view="ai-posting"
            onViewChange={vi.fn()}
            labels={{ "ai-posting": "AI Posting", calendar: "Calendar", editor: "Editor" }}
          /> : undefined}
        />
      </QueryClientProvider>
    </LanguageProvider></AppearanceProvider>,
  );
  return { ...view, client };
}

describe("AiPostingPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockImplementation(async (url?: string) => {
      if (url?.includes("/test-runs"))
        return { data: [] };
      return { data: settings };
    });
    mocks.put.mockResolvedValue({ data: settings });
    mocks.post.mockResolvedValue({ data: {} });
    mocks.resolveCustomEmojiDocuments.mockResolvedValue({ packs: [] });
  });

  it.each(["classic", "v2"] as const)("lets the channel explicitly enable and save its retained daily budget in %s", async (design) => {
    mocks.get.mockImplementation(async (url?: string) => ({ data: url?.includes("/test-runs") ? [] : { ...settings, configuration: { ...settings.configuration, aiDailyBudget: "3.5", aiDailyBudgetEnabled: false } } }));
    renderPage(false, "Channel", design, TestI18nProvider);
    const toggle = await screen.findByRole("button", { name: /Limit daily AI spending/ });
    expect(screen.getByLabelText("Daily AI budget (USD)")).toHaveValue("3.5");
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Daily AI budget (USD)"), { target: { value: "2.25" } });
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    expect(mocks.put.mock.calls[0][1].configuration).toMatchObject({ aiDailyBudget: "2.25", aiDailyBudgetEnabled: true });
  });

  it("uses the new version when a budget edit continues while saving", async () => {
    let version = 1;
    let finish!: (value: unknown) => void;
    mocks.get.mockImplementation(async (url?: string) => ({ data: url?.includes("/test-runs") ? [] : { ...settings, configurationVersion: version, configuration: { ...settings.configuration, aiDailyBudget: "3.5", aiDailyBudgetEnabled: true } } }));
    mocks.put.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue({ data: { ...settings, configurationVersion: 3 } });
    renderPage(false, "Channel", "classic", TestI18nProvider);
    const amount = await screen.findByLabelText("Daily AI budget (USD)");
    fireEvent.change(amount, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(1));
    fireEvent.change(amount, { target: { value: "5" } });
    version = 2;
    await act(async () => finish({ data: { ...settings, configurationVersion: 2 } }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save settings/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
    expect(mocks.put.mock.calls[1][1]).toMatchObject({ expectedConfigurationVersion: 2, configuration: { aiDailyBudget: "5" } });
  });

  it("uses the imported version for a new budget edit after discarding the old draft", async () => {
    let version = 1;
    mocks.get.mockImplementation(async (url?: string) => ({ data: url?.includes("/test-runs") ? [] : { ...settings, configurationVersion: version, configuration: { ...settings.configuration, aiDailyBudget: "3.5", aiDailyBudgetEnabled: true } } }));
    mocks.post.mockImplementation(async () => { version = 2; return { data: {} }; });
    renderPage(false, "Channel", "classic", TestI18nProvider);
    fireEvent.change(await screen.findByLabelText("Daily AI budget (USD)"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("link", { name: /Import/ }));
    fireEvent.change(screen.getByTestId("managed-posts-import-source"), { target: { value: '{"topic":"Imported"}' } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/ }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    await waitFor(() => expect(mocks.get.mock.calls.filter(([url]) => url?.endsWith('/ai-posting')).length).toBeGreaterThan(1));
    fireEvent.click(screen.getByRole("link", { name: /Autopilot/ }));
    fireEvent.change(screen.getByLabelText("Daily AI budget (USD)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    expect(mocks.put.mock.calls[0][1]).toMatchObject({ expectedConfigurationVersion: 2, configuration: { aiDailyBudget: "5" } });
    window.history.replaceState(window.history.state, "", "/");
  });

  it("does not send an untouched legacy budget while saving other settings", async () => {
    mocks.get.mockImplementation(async (url?: string) => ({ data: url?.includes("/test-runs") ? [] : { ...settings, configuration: { ...settings.configuration, aiDailyBudget: "3.5", aiDailyBudgetEnabled: false } } }));
    renderPage(false, "Channel", "classic", TestI18nProvider);
    fireEvent.click(await screen.findByRole("link", { name: "Channel idea" }));
    fireEvent.change(screen.getByDisplayValue("Readers"), { target: { value: "New readers" } });
    fireEvent.click(screen.getByRole("button", { name: /Save settings/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    expect(mocks.put.mock.calls[0][1].configuration).not.toHaveProperty("aiDailyBudgetEnabled");
    expect(mocks.put.mock.calls[0][1].configuration).not.toHaveProperty("aiDailyBudget");
    window.history.replaceState(window.history.state, "", "/");
  });

  it.each(["classic", "v2"] as const)("shows every setting in English in the %s design", async (design) => {
    renderPage(false, "Channel", design, TestI18nProvider);
    const region = await screen.findByRole("region", { name: "AI Posting settings" });
    expect(screen.getByRole("group", { name: "AI Posting sections" })).toHaveTextContent("Channel ideaHow to writeMedia");
    // Hidden tabs stay mounted, so one look covers all of them; a language keeps its own name.
    const words = `${region.textContent} ${Array.from(region.querySelectorAll("[aria-label],[placeholder],[title]"), (node) => ["aria-label", "placeholder", "title"].map((name) => node.getAttribute(name) ?? "").join(" ")).join(" ")}`;
    expect(words.replace(/Русский|Українська/g, "")).not.toMatch(/[А-Яа-яЁё]{2,}/);
  });

  it("shows the publication tabs, settings tabs, and analysis action in one toolbar", async () => {
    renderPage(true);
    const navigation = screen.getByRole("tablist", { name: "Публикации канала" });
    const analysis = await screen.findByRole("button", { name: "Детальный анализ канала" });
    const settings = screen.getByRole("group", { name: "Разделы AI Posting" });
    expect(navigation.nextElementSibling).toBe(settings);
    expect(settings.nextElementSibling).toBe(analysis);
    expect(navigation.parentElement).toHaveClass("@min-[54rem]:flex-nowrap");
    expect(screen.getByRole("region", { name: "Настройки AI Posting" })).not.toContainElement(settings);
    expect(analysis).toHaveClass("ml-auto", "bg-blue-600");
    expect(screen.getByRole("region", { name: "Настройки AI Posting" })).not.toContainElement(analysis);
  });

  it("shows the number of posts label in the field in the new design", async () => {
    renderPage(true, "Channel", "v2");
    const tabs = await screen.findByRole("group", { name: "Разделы AI Posting" });
    expect(tabs).toHaveClass("@min-[54rem]:ml-auto");
    expect(tabs.parentElement?.lastElementChild).toBe(tabs);
    expect(screen.queryByRole("button", { name: "Детальный анализ канала" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Bot API/ })).toBeNull();
    expect(screen.getByText("Число постов")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Число постов" })).toBeVisible();
  });

  it("keeps the label, the switch and the analysis in the classic design", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: /Bot API/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Детальный анализ канала" })).toBeVisible();
    expect(screen.getByText("Число постов")).toBeVisible();
    expect(screen.getByRole("group", { name: "Разделы AI Posting" })).not.toHaveClass("@min-[54rem]:ml-auto");
  });

  // The draft is made while the server holds `true`; then someone turns the choice off elsewhere.
  async function editWithStaleBotApiChoice(design: "classic" | "v2") {
    let viaBot = true;
    mocks.get.mockImplementation(async (url?: string) => ({
      data: url?.includes("/test-runs") ? [] : {
        ...settings,
        configurationVersion: viaBot ? 1 : 2,
        configuration: { ...settings.configuration, autopilotScheduleViaBot: viaBot },
      },
    }));
    const { client } = renderPage(false, "Channel", design);
    fireEvent.click(await screen.findByRole("link", { name: "Идея канала" }));
    const audience = screen.getByDisplayValue("Readers");
    fireEvent.change(audience, { target: { value: "New readers" } });
    viaBot = false;
    await act(async () => {
      await client.invalidateQueries();
      // The query library tells the page about new data on the next tick.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return audience;
  }

  it.each([["v2", false], ["classic", true]] as const)(
    "in the %s design a stale draft sends the Bot API choice: %s",
    async (design, sent) => {
      await editWithStaleBotApiChoice(design);
      fireEvent.click(screen.getByRole("button", { name: /Сохранить настройки/ }));
      await waitFor(() => expect(mocks.put).toHaveBeenCalled());
      const body = mocks.put.mock.calls[0][1];
      expect(body.expectedConfigurationVersion).toBe(2);
      expect(body.configuration.audience).toBe("New readers");
      expect("autopilotScheduleViaBot" in body.configuration).toBe(sent);
      if (sent) expect(body.configuration.autopilotScheduleViaBot).toBe(true);
    },
  );

  it.each(["Автопилот", "Как писать", "Медиа"])("leaves the hidden choice out when saved from the %s tab", async (tab) => {
    await editWithStaleBotApiChoice("v2");
    fireEvent.click(screen.getByRole("link", { name: tab }));
    fireEvent.click(screen.getByRole("button", { name: /Сохранить настройки/ }));
    await waitFor(() => expect(mocks.put).toHaveBeenCalled());
    expect(mocks.put.mock.calls[0][1].configuration).not.toHaveProperty("autopilotScheduleViaBot");
  });

  it("does not call the new design's form changed because of the hidden Bot API choice", async () => {
    const audience = await editWithStaleBotApiChoice("v2");
    const save = screen.getByRole("button", { name: /Сохранить настройки/ });
    expect(save).toBeEnabled();
    fireEvent.change(audience, { target: { value: "Readers" } });
    await waitFor(() => expect(save).toBeDisabled());
  });

  it("opens Autopilot first when the URL does not select a settings tab", async () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("aiPostingTab");
    window.history.replaceState(window.history.state, "", url);
    renderPage();
    const tab = await screen.findByRole("link", { name: "Автопилот" });
    expect(tab).toHaveAttribute("aria-current", "page");
    expect(tab.parentElement?.firstElementChild).toBe(tab);
  });

  it("falls back to Autopilot for the removed chat tab URL", async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", "chat");
    window.history.replaceState(window.history.state, "", url);
    renderPage();

    expect(await screen.findByRole("link", { name: "Автопилот" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "Чат" })).not.toBeInTheDocument();
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringMatching(/ai-posting\/chat/), expect.anything());
  });

  it("keeps expanded subspheres and card edit actions accessible across settings tabs", async () => {
    const sphere = {
      id: "wellbeing", name: "Психологія та внутрішня опора", emoji: "🌿", tier: "PRIMARY",
      parentId: null, description: "", sources: [], mediaPreferenceId: null,
    };
    const child = { ...sphere, id: "rest", name: "Сон і відновлення після виснаження", parentId: sphere.id };
    const rubric = { id: "review", name: "Детальний розбір життєвої ситуації", sphereId: sphere.id, emoji: "📝", description: "", goal: "", lengthIds: ["long"] };
    const length = { id: "long", name: "Розгорнутий матеріал", emoji: "📖", minCharacters: 700, maxCharacters: 1200 };
    const media = { id: "real-photo", name: "Природні фотографії повсякденного життя", emoji: "🎨", purpose: "BOTH", description: "", references: [] };
    mocks.get.mockImplementation(async (url?: string) => ({
      data: url?.includes("/test-runs") ? [] : {
        ...settings,
        configuration: { ...settings.configuration, spheres: [sphere, child], rubrics: [rubric], lengths: [length], mediaPreferences: [media] },
      },
    }));
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", "idea");
    window.history.replaceState(window.history.state, "", url);
    renderPage();

    const disclosure = await screen.findByRole("button", { name: /Психологія та внутрішня опора.*подсфер/, expanded: false });
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: `Редактировать подсферу ${child.name}` })).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Рубрики" }));
    fireEvent.click(screen.getByRole("button", { name: `Редактировать рубрику ${rubric.name}` }));
    expect(screen.getByRole("dialog", { name: "Редактировать рубрику" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));

    fireEvent.click(screen.getByRole("tab", { name: "Длины" }));
    fireEvent.click(screen.getByRole("button", { name: `Редактировать длину ${length.name}` }));
    expect(screen.getByDisplayValue(length.name)).toBeVisible();

    fireEvent.click(screen.getByRole("link", { name: "Медиа" }));
    expect(screen.getByText(media.name)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Редактировать предпочтение 1" }));
    expect(screen.getByRole("dialog", { name: "Редактировать предпочтение" })).toBeVisible();
  });

  it("keeps the active settings section in the URL", async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("aiPostingTab", "images");
    window.history.replaceState(window.history.state, "", url);
    const view = renderPage();

    expect(await screen.findByRole("link", { name: "Медиа" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    fireEvent.click(screen.getByRole("link", { name: "Идея канала" }));
    expect(
      new URLSearchParams(window.location.search).get("aiPostingTab"),
    ).toBe("idea");

    view.unmount();
    renderPage();
    expect(
      await screen.findByRole("link", { name: "Идея канала" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("loads current settings without requiring an initial save", async () => {
    renderPage();
    expect(
      await screen.findByRole("button", { name: /Сгенерировать/ }),
    ).toBeEnabled();
    expect(
      screen.queryByText("Сначала сохраните текущие настройки AI Posting."),
    ).not.toBeInTheDocument();
  });

  it.each([
    { sourceType: "BOT", viaBot: false, characters: 1000, limit: 1024, messages: 1 },
    { sourceType: "MTPROTO", viaBot: false, characters: 3000, limit: 4096, messages: 1 },
    { sourceType: "BOT", viaBot: false, characters: 4096, limit: 1024, messages: 1 },
    { sourceType: "MTPROTO", viaBot: true, characters: 4096, limit: 1024, messages: 1 },
    { sourceType: "MTPROTO", viaBot: false, characters: 4096, limit: 1024, messages: 2 },
    { sourceType: null, viaBot: false, characters: 4096, limit: 1024, messages: 2 },
    { sourceType: "BOT", viaBot: false, characters: 4097, limit: 1024, messages: 2 },
  ] as const)(
    "previews a $characters-character photo post for $sourceType (autopilot via Bot API: $viaBot)",
    async ({ sourceType, viaBot, characters, limit, messages }) => {
      const signature = "Ментор | Саморозвиток";
      const channelLink = "https://t.me/mentor_example";
      const body = "А".repeat(characters - signature.length - 2);
      const run = {
        ...completedRun,
        publications: [{
          ...completedRun.publications[0],
          savedPostId: "saved-post",
          imageUrl: "https://media.example/photo.jpg",
          text: `${body}

[${signature}](${channelLink})`,
        }],
      };
      mocks.get.mockImplementation(async (url: string) => ({
        data: url.endsWith("/test-runs") ? [run] : {
          ...settings,
          configuration: { ...settings.configuration, autopilotScheduleViaBot: viaBot },
        },
      }));

      renderPage(false, "Channel", "classic", RussianI18nProvider, {
        source: sourceType ? { sourceId: "publisher", sourceType, displayName: "Publisher", isPremium: false } : null,
        captionLengthMax: limit,
        messageLengthMax: 4096,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons: false,
        checkedAt: null,
        isFallback: false,
      });

      const carousel = await screen.findByRole("region", { name: "Предпросмотр публикаций" });
      expect(carousel.querySelectorAll(".telegram-message-bubble")).toHaveLength(messages);
      if (messages === 1) {
        expect(within(carousel).getByRole("link", { name: signature })).toHaveAttribute("href", channelLink);
      }
    },
  );

  it("uses the current channel title across publications even when the selector title is stale", async () => {
    mocks.get.mockImplementation(async (url: string) => ({
      data: url.endsWith("/test-runs") ? [completedRun] : {
        ...settings,
        channel: { id: "channel-1", title: "Бізнес-патерни" },
      },
    }));

    renderPage(false, "Alex SS");
    const carousel = within(await screen.findByRole("region", { name: "Предпросмотр публикаций" }));
    expect(carousel.getByText("Бізнес-патерни")).toBeVisible();
    expect(carousel.getByText("First publication")).toBeVisible();

    fireEvent.click(carousel.getByRole("button", { name: "Следующая публикация" }));
    expect(carousel.getByText("Бізнес-патерни")).toBeVisible();
    expect(carousel.getByText("Second publication")).toBeVisible();
    expect(carousel.queryByText("Alex SS")).not.toBeInTheDocument();
  });

  it.each([
    ["another channel", { id: "channel-2", title: "Other channel" }],
    ["a missing channel ID", { title: "Unverified title" }],
    ["a blank title", { id: "channel-1", title: "  " }],
    ["no channel in settings", undefined],
  ])("uses the selected title when settings have %s", async (_reason, channel) => {
    mocks.get.mockImplementation(async (url: string) => ({
      data: url.endsWith("/test-runs") ? [completedRun] : { ...settings, channel },
    }));

    renderPage(false, "Selected channel");
    const carousel = within(await screen.findByRole("region", { name: "Предпросмотр публикаций" }));
    expect(carousel.getByText("Selected channel")).toBeVisible();
  });

  it("treats settings reverted to the saved value as clean", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: "Медиа" }));
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const avatarToggle = screen.getByRole("button", {
      name: "Добавлять аватар канала на медиа",
    });
    fireEvent.click(avatarToggle);
    const x = screen.getByRole("textbox", { name: "X" });
    fireEvent.change(x, { target: { value: "92.5" } });
    expect(x).toHaveValue("92.5");
    fireEvent.change(x, { target: { value: "100" } });
    const opacity = await screen.findByRole("slider", {
      name: "Непрозрачность водяного знака",
    });
    fireEvent.keyDown(opacity, { key: "ArrowLeft" });
    fireEvent.keyDown(opacity, { key: "End" });
    fireEvent.click(avatarToggle);
    vi.unstubAllGlobals();

    expect(screen.getByRole("button", { name: /Сгенерировать/ })).toBeEnabled();
    expect(
      screen.queryByText("Сначала сохраните текущие настройки AI Posting."),
    ).not.toBeInTheDocument();
  });

  it("saves the Bot API scheduling choice from the Autopilot tab", async () => {
    window.history.replaceState(null, "", "/?aiPostingTab=autopilot");
    let stored = settings;
    mocks.get.mockImplementation(async (url?: string) => ({
      data: url?.includes("/test-runs") ? [] : stored,
    }));
    mocks.put.mockImplementation(async (_url, body) => {
      stored = { ...settings, configuration: body.configuration };
      return { data: stored };
    });
    renderPage();
    const toggle = await screen.findByRole("button", {
      name: "Планировать новые посты автопилота через Bot API",
    });
    const save = screen.getByRole("button", { name: /Сохранить настройки/ });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(save).toBeDisabled();
    fireEvent.click(toggle);
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(stored.configuration).toHaveProperty("autopilotScheduleViaBot", true);
  });

  it("keeps the unsaved Bot API choice when saving fails", async () => {
    window.history.replaceState(null, "", "/?aiPostingTab=autopilot");
    mocks.put.mockRejectedValue(new Error("offline"));
    renderPage();
    const toggle = await screen.findByRole("button", {
      name: "Планировать новые посты автопилота через Bot API",
    });
    const save = screen.getByRole("button", { name: /Сохранить настройки/ });
    fireEvent.click(toggle);
    fireEvent.click(save);
    expect(await screen.findByText("Не удалось сохранить настройки.")).toBeVisible();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(save).toBeEnabled();
  });

  it("saves an edit from the writing section", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: "Идея канала" }));
    fireEvent.change(
      screen.getByPlaceholderText(
        "Кому адресованы публикации и что важно этой аудитории",
      ),
      {
        target: { value: "Readers who need practical ideas" },
      },
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Сохранить настройки" }),
    );

    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        expect.stringContaining("/ai-posting"),
        expect.objectContaining({
          configuration: expect.objectContaining({
            topic: "Practical guidance",
            audience: "Readers who need practical ideas",
          }),
        }),
      ),
    );
  });

  it("restores the generated base ending without replacing custom ending text", async () => {
    mocks.get.mockImplementation(async (url?: string) => {
      if (url?.includes("/test-runs"))
        return { data: [] };
      return {
        data: {
          ...settings,
          configuration: {
            ...settings.configuration,
            ending: "Авторская подпись",
          },
          channel: {
            id: "channel-1",
            title: "Science",
            username: "science_channel",
            presentationIconPresentation: {
              type: "unicode",
              value: "📣",
              telegramCustomEmojiId: "987654321",
            },
          },
        },
      };
    });
    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: "Как писать" }));
    expect(screen.getByText("Авторская подпись")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Вернуть базовую" }));
    expect(screen.getByRole("link", { name: /Science/ })).toHaveAttribute(
      "href",
      "https://t.me/science_channel",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Сохранить настройки" }),
    );
    await waitFor(() =>
      expect(mocks.put).toHaveBeenCalledWith(
        expect.stringContaining("/ai-posting"),
        expect.objectContaining({
          configuration: expect.objectContaining({
            ending: "",
          }),
        }),
      ),
    );
  });

  it("renders the default ending as a Telegram preview with resolved premium emoji", async () => {
    mocks.get.mockImplementation(async (url?: string) => {
      if (url?.includes("/test-runs"))
        return { data: [] };
      return {
        data: {
          ...settings,
          channel: {
            id: "channel-1",
            title: "Science",
            username: "science_channel",
            presentationIconPresentation: {
              type: "unicode",
              value: "📣",
              telegramCustomEmojiId: "987654321",
            },
          },
        },
      };
    });
    mocks.resolveCustomEmojiDocuments.mockResolvedValue({
      packs: [
        {
          id: "pack-1",
          title: "Channel icons",
          emojis: [
            {
              documentId: "987654321",
              alt: "📣",
              kind: "STATIC",
              assetUrl: "https://cdn.example/megaphone.webp",
            },
          ],
        },
      ],
    });

    renderPage();
    fireEvent.click(await screen.findByRole("link", { name: "Как писать" }));

    expect(
      await screen.findByRole("link", { name: /Science/ }),
    ).toHaveAttribute("href", "https://t.me/science_channel");
    expect(await screen.findByAltText("📣")).toHaveAttribute(
      "src",
      "https://cdn.example/megaphone.webp",
    );
    expect(screen.queryByText(/tg:\/\/emoji\?id=/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Science" })).toHaveAttribute(
      "href",
      "https://t.me/science_channel",
    );
    const chat = screen.getByText("Science", { selector: "p" });
    expect(chat.closest(".telegram-preview-wallpaper")).toContainElement(
      screen.getByAltText("📣"),
    );
  });
});
