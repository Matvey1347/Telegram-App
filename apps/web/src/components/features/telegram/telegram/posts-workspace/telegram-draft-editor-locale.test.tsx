import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import commonEn from "@/i18n/locales/en/telegram/posts/common";
import editorEn from "@/i18n/locales/en/telegram/posts/editor";
import commonRu from "@/i18n/locales/ru/telegram/posts/common";
import editorRu from "@/i18n/locales/ru/telegram/posts/editor";
import { I18nProvider, useI18n } from "@/providers/i18n-provider";
import { TelegramDraftEditor } from "./telegram-draft-editor";
import type { TelegramPostWorkspaceModel } from "./use-telegram-post-workspace";

const pushToast = vi.hoisted(() => vi.fn());
const slotTime = new Date();
slotTime.setHours(23, 50, 0, 0);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

vi.mock("next/navigation", () => ({ usePathname: () => "/new/telegram-posts/channel/editor" }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }) }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { role: "owner", access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  workspaceMembersApi: { select: async () => [] },
  telegramPublicationSchedulesApi: {
    occurrences: async () => [{
      slotId: "slot", scheduledAt: slotTime.toISOString(), title: "Вечер", kind: "CONTENT", time: "23:50",
      timezone, state: "AVAILABLE", isOptional: true,
    }],
  },
}));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: () => null }));
vi.mock("@/components/features/telegram/telegram/lazy-telegram-text-editor", () => ({ LazyTelegramTextEditor: () => null }));
vi.mock("@/components/features/telegram/telegram/telegram-post-send-to-bot-button", () => ({ TelegramPostSendToBotButton: () => null }));

function Editor() {
  const { t } = useI18n();
  const model = {
    t, title: "", text: "", channelId: "channel", icon: null, editing: null, editingMeta: null,
    mode: "schedule", effectivePublishingMode: "schedule", scheduleTimezone: timezone, internalLinkScheduledAt: null,
    deleteAfterHours: null, assignedMemberId: null, posts: {}, buttonRows: [], imageUrls: [],
    mediaItems: [{ kind: "PHOTO", url: "https://example.com/photo.jpg" }],
    remotePostMediaItems: [], incomingInternalLinkPosts: [], outgoingInternalLinks: [],
    pendingPostSaves: [], savingPostIds: [], returnManagedPostToDraft: {}, setMediaItems: vi.fn(),
  };
  return <TelegramDraftEditor model={model as unknown as TelegramPostWorkspaceModel} />;
}

function renderIn(locale: "ru" | "en") {
  const catalogs = locale === "ru"
    ? { "telegram/posts/common": commonRu, "telegram/posts/editor": editorRu }
    : { "telegram/posts/common": commonEn, "telegram/posts/editor": editorEn };
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <I18nProvider initialLocale={locale} preloadedCatalogs={catalogs}><Editor /></I18nProvider>
  </QueryClientProvider>);
}

/** Everything a person reads or hears on the screen, without product and format names. */
function englishTexts() {
  const texts: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? "");
  for (const element of document.body.querySelectorAll("*"))
    for (const name of ["aria-label", "title", "placeholder", "alt"]) texts.push(element.getAttribute(name) ?? "");
  return texts.filter((text) => /[A-Za-z]{2,}/.test(text.replace(/\b(Telegram|GIF|MP4|WebM)\b/g, "")));
}

const enterUrl = (placeholder: string, add: string) => {
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: "not a link" } });
  fireEvent.click(screen.getByRole("button", { name: add }));
};

describe("post editor language", () => {
  beforeEach(() => pushToast.mockReset());

  it("shows the whole editor in Russian", async () => {
    renderIn("ru");
    expect(screen.getByRole("textbox", { name: /Внутреннее название/ })).toBeRequired();
    expect(await screen.findByRole("button", { name: /23:50 · .*Необязательный/ })).toBeInTheDocument();
    expect(screen.getAllByText("Не удалять автоматически").length).toBeGreaterThan(0);
    expect(screen.getByText("Медиа (фото, видео, GIF)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Выбрать файлы" })).toBeInTheDocument();
    expect(screen.getByText("Ссылка на медиа")).toBeVisible();
    expect(englishTexts()).toEqual([]);
    enterUrl("Прямая ссылка на фото, видео или GIF", "Добавить");
    expect(screen.getByText("Ссылка на медиа")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Ссылка на медиа" })).toHaveValue("not a link");
    expect(pushToast).toHaveBeenCalledWith("Вставьте ссылку, которая начинается с http или https.", "error");
  });

  it("keeps the English texts for the English interface", async () => {
    renderIn("en");
    expect(screen.getByRole("textbox", { name: /Internal title/ })).toBeRequired();
    expect(await screen.findByRole("button", {
      name: "23:50 · 📝 Regular publication · Вечер · Available · Optional — can be skipped on some days",
    })).toBeInTheDocument();
    expect(screen.getAllByText("No auto-delete").length).toBeGreaterThan(0);
    for (const text of ["Remove after publication", "The post will be deleted from Telegram after publication.",
      "Publication time", "Media (photos, video, GIF)", "Drop or paste photos, video or GIF", "PHOTO",
      "Images, GIFs, MP4, or WebM up to 20 MB"]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText("Up to 10 photos/videos; GIF is sent separately.")).toBeInTheDocument();
    enterUrl("Direct image, video or GIF URL", "Add");
    expect(pushToast).toHaveBeenCalledWith("Enter a valid HTTP or HTTPS media URL.", "error");
  });
});
