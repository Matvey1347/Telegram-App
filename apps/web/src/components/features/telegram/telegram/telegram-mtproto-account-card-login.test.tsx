import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import russian from "@/i18n/locales/ru/channel-windows";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import type { TelegramUserAccount } from "@/lib/api";
import { TelegramMtprotoAccountCard } from "./telegram-mtproto-account-card";
import { TelegramSourceChannelAccessList } from "./telegram-source-channel-access-list";

const mocks = vi.hoisted(() => ({ design: "v2" }));
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: { design: mocks.design, theme: "light" },
  }),
}));
vi.mock("@/providers/i18n-provider", () => ({
  useOptionalI18n: () => ({
    locale: "ru",
    t: (key: keyof typeof russian, values?: TranslationValues) =>
      interpolateTranslation(russian[key], values),
  }),
}));
vi.mock("./telegram-crm-account-capabilities", () => ({
  TelegramCrmAccountCapabilitiesModal: () => null,
}));

const account: TelegramUserAccount = {
  id: "account-1",
  label: "Manager",
  apiId: "1",
  username: "manager",
  firstName: "Manager",
  phoneMasked: "+48***97",
  isPremium: false,
  captionLengthMax: 1024,
  messageLengthMax: 4096,
  crmSyncEnabled: false,
  crmSendEnabled: false,
  mtprotoPublishingEnabled: false,
  status: "pending",
  lastErrorMessage: "Account is not connected yet",
  isActive: false,
};

function card(changes: Partial<TelegramUserAccount> = {}) {
  const actions = { onStartLogin: vi.fn(), onRefreshQr: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TelegramMtprotoAccountCard
        account={{ ...account, ...changes }}
        canManage
        isStartingLogin={false}
        {...actions}
        onEnterCode={vi.fn()}
        onPassword={vi.fn()}
        onSynchronize={vi.fn()}
        onSync={vi.fn()}
        onDelete={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return actions;
}

describe("signing a Telegram account in from its card", () => {
  beforeEach(() => {
    mocks.design = "v2";
  });

  it("offers QR next to the code at once, in the interface language", () => {
    const actions = card();
    fireEvent.click(screen.getByRole("button", { name: "Войти по QR" }));
    expect(actions.onRefreshQr).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Войти по коду" }));
    expect(actions.onStartLogin).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Статус: не подключён")).toBeInTheDocument();
    expect(screen.getByText("Телефон: +48***97")).toBeInTheDocument();
    expect(screen.getByText("Проверен: -")).toBeInTheDocument();
    expect(screen.getByText("Аккаунт ещё не подключён")).toBeInTheDocument();
    for (const english of [
      "Start login",
      "Status: pending",
      "Phone: +48***97",
      "Account is not connected yet",
    ])
      expect(screen.queryByText(english)).toBeNull();
  });

  it("says at once that the server is closed for the account, instead of login buttons", () => {
    card({ loginClosedReason: "transport_closed" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Подключение здесь недоступно.",
    );
    expect(screen.queryByRole("button", { name: "Войти по QR" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Войти по коду" })).toBeNull();
  });

  it("keeps the real status and error visible when sign-in is unavailable", () => {
    card({ status: "error", loginClosedReason: "transport_closed", lastErrorMessage: "Session expired" });
    expect(screen.getByText("Статус: ошибка")).toBeInTheDocument();
    expect(screen.getByText("Session expired")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Подключить" })).not.toBeInTheDocument();
  });

  it("offers only QR where the copy keeps no phone", () => {
    card({ codeLoginUnavailable: true });
    expect(
      screen.getByRole("button", { name: "Войти по QR" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Войти по коду" })).toBeNull();
    expect(screen.getByText(/вход только по QR/)).toBeInTheDocument();
  });

  it("offers QR to a switched-off account only where the stand says it may sign in", () => {
    card({ status: "disabled" });
    expect(screen.queryByRole("button", { name: "Войти по QR" })).toBeNull();
    cleanup();
    const actions = card({
      status: "disabled",
      localStandLogin: true,
      codeLoginUnavailable: true,
    });
    expect(screen.getByText("Статус: не подключён")).toBeInTheDocument();
    expect(screen.queryByText("Аккаунт ещё не подключён")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Подключить" }));
    expect(actions.onRefreshQr).toHaveBeenCalledTimes(1);
  });

  it("does not warn about a closed server on a connected account", () => {
    card({
      status: "connected",
      loginClosedReason: "transport_closed",
      lastErrorMessage: undefined,
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("speaks the interface language in the classic design too, with QR offered", () => {
    mocks.design = "classic";
    card();
    expect(
      screen.getByRole("button", { name: "Войти по QR" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Войти по коду" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Status: pending")).not.toBeInTheDocument();
  });

  it("names the channel access of an account in the interface language", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TelegramSourceChannelAccessList
          sourceId="account-1"
          sourceType="MTPROTO"
          queryFn={async () => []}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Доступ к каналам")).toBeInTheDocument();
    expect(screen.getByText("Показать каналы")).toBeInTheDocument();
  });
});
