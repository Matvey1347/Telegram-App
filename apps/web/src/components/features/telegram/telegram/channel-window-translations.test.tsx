import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useUiLocale, useUiText } from "@/i18n/ui-text";
import { I18nProvider } from "@/providers/i18n-provider";
import { renderWithProviders } from "@/test/render-with-providers";
import { ChannelAccessBadge } from "./channel-access-badge";
import { getChannelContentHorizonIndicator } from "./channel-booking-indicator";
import { ChannelActionsMenu, ChannelMenuAction } from "./channel-card-actions";
import { ChannelSyncScopeModal } from "./channel-sync-scope-modal";
import { useWindowText } from "./use-window-text";

vi.mock("./channel-settings-modal", () => ({ ChannelSettingsModal: () => null }));

function Copy() {
  const copy = { tx: useUiText(), locale: useUiLocale() };
  const { say, v2 } = useWindowText();
  const planned = getChannelContentHorizonIndicator({ futureScheduledTotal: 1, lastScheduledAt: "2026-07-05T12:00:00" }, new Date("2026-07-01T12:00:00"), copy);
  const nothing = getChannelContentHorizonIndicator(undefined, undefined, copy);
  return <>
    <ChannelAccessBadge accessMode="PRIVATE_JOIN_REQUEST" />
    <p>{planned.label}</p>
    <p>{nothing.label}</p>
    <p>{v2 ? "new design" : say("channelWindows.chooseEmoji")}</p>
  </>;
}

describe("channel windows in the interface language", () => {
  it.each([
    ["ru", ["Приватный · по заявкам", "Контент запланирован до 5 июл.", "⚠️ Нет запланированного контента"]],
    ["en", ["Private · Join requests", "Content planned through Jul 5", "⚠️ No planned content"]],
  ] as const)("translates badges, dates and the classic windows (%s)", (locale, texts) => {
    renderWithProviders(<I18nProvider initialLocale={locale}><Copy /></I18nProvider>);
    for (const text of texts) expect(screen.getByText(text)).toBeInTheDocument();
    expect(Boolean(screen.queryByText("Choose emoji"))).toBe(locale === "en");
  });

  it("keeps settings right after posts when the menu is in Russian", async () => {
    function Menu() {
      const tx = useUiText();
      return <ChannelActionsMenu channel={{ id: "c1", title: "Freudzone" } as never} archived={false} canArchive>
        <ChannelMenuAction label={tx("Posts")} icon={null} onClick={vi.fn()} />
        <ChannelMenuAction label="ZZ" icon={null} onClick={vi.fn()} />
      </ChannelActionsMenu>;
    }
    renderWithProviders(<I18nProvider initialLocale="ru"><Menu /></I18nProvider>);
    expect(screen.getByRole("button", { name: "Канал настроен на 0%. Открыть настройки" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Действия: Freudzone" }));
    const labels = Array.from(screen.getByRole("menu").querySelectorAll("a,button")).map((item) => item.textContent?.trim());
    expect(labels.slice(0, 3)).toEqual(["Посты", "Настройки", "ZZ"]);
  });

  it("names every sync source in Russian", () => {
    renderWithProviders(<I18nProvider initialLocale="ru">
      <ChannelSyncScopeModal open title="T" description="D" helperText="H" submitLabel="S" isSyncing={false}
        selection={{ syncIncludePublicInfo: true } as never} onClose={vi.fn()} onSelectionChange={vi.fn()} onSubmit={vi.fn()} />
    </I18nProvider>);
    expect(screen.getByRole("checkbox", { name: /Публичные данные/ })).toBeChecked();
    for (const box of screen.getAllByRole("checkbox")) expect(box.closest("label")?.textContent).not.toMatch(/(?!Telegram)\b[A-Za-z]{3,}/);
    expect(screen.getByText("Выбрано: 1/8")).toBeInTheDocument();
  });
});
