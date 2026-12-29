import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { TelegramPostDraftEditor } from "./telegram-post-draft-editor";

const mocks = vi.hoisted(() => ({ design: "v2", pushToast: vi.fn() }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: mocks.design, theme: "light" } }),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: mocks.pushToast }) }));

beforeEach(() => { mocks.design = "v2"; mocks.pushToast.mockClear(); vi.restoreAllMocks(); });

const photo = { kind: "PHOTO" as const, url: "https://cdn.test/photo.jpg" };
const mount = (locale: "ru" | "en" = "ru") => render(<I18nProvider initialLocale={locale}>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TelegramPostDraftEditor channelTitle="Канал" onChange={vi.fn()}
      draft={{ title: "Пост", text: "", imageUrls: [photo.url], mediaItems: [photo], buttonRows: [] }} />
  </QueryClientProvider>
</I18nProvider>);
const addUrl = (url: string) => {
  fireEvent.change(screen.getByPlaceholderText("Прямая ссылка на фото, видео или GIF"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
};
const pick = (file: File) =>
  fireEvent.change(screen.getByRole("region", { name: "Область для медиа" }).querySelector('input[type="file"]')!, { target: { files: [file] } });

it("names every field of the post editor in Russian in the new design", () => {
  mount();
  for (const text of ["Название поста", "Текст поста", "Медиа (фото, видео, GIF)", "Перетащите или вставьте фото, видео или GIF",
    "Фото, GIF, MP4 или WebM до 20 МБ", "До 10 фото и видео. GIF отправляется отдельно.", "Фото"]) expect(screen.getByText(text)).toBeVisible();
  expect(screen.getByRole("region", { name: "Область для медиа" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Выбрать файлы" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Убрать медиа" })).toBeEnabled();
  expect(screen.getByPlaceholderText("Напишите текст поста…")).toBeVisible();
});

it("explains upload and link errors in Russian", async () => {
  vi.spyOn(telegramChannelsApi, "uploadManagedPostMedia").mockRejectedValue(new Error("Network Error"));
  mount();
  addUrl("https://cdn.test/a.gif");
  expect(mocks.pushToast).toHaveBeenLastCalledWith("GIF должен быть единственным медиа в посте.", "error");
  addUrl("https://cdn.test/opaque");
  expect(mocks.pushToast).toHaveBeenLastCalledWith("Не удалось определить тип медиа. Вставьте прямую ссылку на файл фото, видео или GIF.", "error");
  addUrl("ссылка");
  expect(mocks.pushToast).toHaveBeenLastCalledWith("Вставьте ссылку, которая начинается с http или https.", "error");
  pick(new File(["x"], "a.txt", { type: "text/plain" }));
  expect(mocks.pushToast).toHaveBeenLastCalledWith("Подходят только фото, GIF и видео MP4 или WebM.", "error");
  const big = new File(["x"], "a.png", { type: "image/png" });
  Object.defineProperty(big, "size", { value: 21 * 1024 * 1024 });
  pick(big);
  expect(mocks.pushToast).toHaveBeenLastCalledWith("Файл должен быть не больше 20 МБ.", "error");
  pick(new File(["x"], "a.png", { type: "image/png" }));
  await waitFor(() => expect(mocks.pushToast).toHaveBeenLastCalledWith("Не удалось загрузить медиа. Проверьте, что каждый файл не больше 20 МБ.", "error"));
});

it("reports a failed picture pasted into the text in Russian, not in the words of the HTTP client", async () => {
  vi.spyOn(telegramChannelsApi, "uploadManagedPostMedia").mockRejectedValue(Object.assign(new Error("Request failed"), { isAxiosError: true }));
  mount();
  const file = new File(["x"], "a.png", { type: "image/png" });
  fireEvent.paste(screen.getByPlaceholderText("Напишите текст поста…"), { clipboardData: { files: [file], items: [], getData: () => "", types: ["Files"] } });
  await waitFor(() => expect(mocks.pushToast).toHaveBeenCalledWith("Не удалось загрузить вставленную картинку.", "error"));
});

it("speaks the interface language in the classic design too", () => {
  mocks.design = "classic";
  mount("en");
  for (const text of ["Post text", "Media (photos, video, GIF)", "Choose files"]) expect(screen.getByText(text)).toBeVisible();
  expect(screen.getByPlaceholderText("Write or edit the Telegram post…")).toBeVisible();
  cleanup();
  mount("ru");
  for (const text of ["Текст поста", "Медиа (фото, видео, GIF)", "Выбрать файлы"]) expect(screen.getByText(text)).toBeVisible();
});
