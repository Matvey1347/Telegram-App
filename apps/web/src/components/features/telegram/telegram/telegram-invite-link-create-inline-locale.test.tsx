import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { I18nProvider } from "@/providers/i18n-provider";
import { TelegramInviteLinkCreateInline } from "./telegram-invite-link-create-inline";

const mocks = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance: { design: mocks.design, theme: "light" } }),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn(), startOperation: vi.fn() }) }));

beforeEach(() => {
  mocks.design = "v2";
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(telegramChannelsApi, "inviteLinkAccounts").mockResolvedValue([]);
});

const mount = (locale: "ru" | "en") => render(<I18nProvider initialLocale={locale}>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TelegramInviteLinkCreateInline channelId="channel-1" open onCreated={vi.fn()} />
  </QueryClientProvider>
</I18nProvider>);

it("speaks Russian in the new design, with every optional field open", async () => {
  const { container } = mount("ru");
  expect(await screen.findByText("Нет подключённого аккаунта MTProto, который может управлять ссылками этого канала.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Платный вход" }));
  fireEvent.keyDown(screen.getByRole("slider", { name: "Срок действия ссылки" }), { key: "ArrowLeft" });
  fireEvent.keyDown(screen.getByRole("slider", { name: "Лимит вступивших по ссылке" }), { key: "ArrowLeft" });
  expect(screen.getByText("Дата окончания")).toBeVisible();
  expect(screen.getByRole("button", { name: "Отмена" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Создать и выбрать" })).toBeDisabled();
  const words = container.textContent!.replace(/MTProto|Telegram|Stars/g, "");
  expect(words).not.toMatch(/[A-Za-z]{2,}/);
  // HH:MM is the format hint of the shared time field, the same everywhere in the app.
  for (const field of container.querySelectorAll("[placeholder]"))
    expect(field.getAttribute("placeholder")!.replace(/MTProto|Telegram|Stars|HH:MM/g, "")).not.toMatch(/[A-Za-z]{2,}/);
});

it("speaks Russian in the classic design too", async () => {
  mocks.design = "classic";
  mount("ru");
  expect(await screen.findByText("Нет подключённого аккаунта MTProto, который может управлять ссылками этого канала.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Отмена" })).toBeEnabled();
});

it("explains missing Nexeloq permissions in Russian", async () => {
  vi.mocked(telegramChannelsApi.inviteLinkAccounts).mockResolvedValue([{ sourceId: "system-bot-production", displayName: "Nexeloq", role: "ADMIN", avatarUrl: null, canCreate: false, unavailableCode: "permission", unavailableReason: "Give Nexeloq permission" }]);
  mount("ru");
  expect(await screen.findByText(/Разрешите боту Nexeloq добавлять участников в канале/)).toBeVisible();
});
