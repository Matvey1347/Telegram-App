import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountApi,
  memberFinanceApi,
} from "@/lib/api";
import { AccountWorkspace } from "./account-workspace";
import { I18nProvider } from "@/providers/i18n-provider";
import accountEn from "@/i18n/locales/en/account";
import accountRu from "@/i18n/locales/ru/account";

vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: () => <button type="button">Change avatar</button>,
}));
const appearance = { design: "classic" };
vi.mock("@/providers/appearance-provider", () => ({
  useAppearance: () => ({ appearance }),
}));
vi.mock("./appearance-settings", () => ({ AppearanceSettings: () => null }));
vi.mock("@/lib/api", () => ({
  accountApi: { me: vi.fn(), updateMe: vi.fn(), updatePassword: vi.fn() },
  memberFinanceApi: { summaries: vi.fn(), details: vi.fn() },
}));

const me = {
  id: "user-1",
  workspaceMemberId: "member-1",
  email: "alex@example.com",
  name: "Alex",
  createdAt: "2026-08-29",
  avatarIconId: null,
  avatarIcon: null,
  avatarPresentation: null,
  telegramUsername: null,
  assignedTelegramUserAccounts: [
    {
      id: "tg-1",
      label: "Primary",
      username: "alex",
      firstName: "Alex",
      lastName: "K",
      photoUrl: "/alex.jpg",
      status: "connected" as const,
    },
  ],
  workspace: { id: "workspace-1", name: "Business", role: "owner" as const },
};
function renderAccount(locale: "en" | "ru" = "en") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider
        initialLocale={locale}
        preloadedCatalogs={{ account: locale === "ru" ? accountRu : accountEn }}
      >
        <AccountWorkspace />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("AccountWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appearance.design = "classic";
    vi.mocked(accountApi.me).mockResolvedValue(me);
    vi.mocked(accountApi.updateMe).mockResolvedValue(me);
    vi.mocked(accountApi.updatePassword).mockResolvedValue({ success: true });
    vi.mocked(memberFinanceApi.summaries).mockResolvedValue([]);
  });

  it.each(["classic", "v2"] as const)("shows profile and password tabs at once in the %s design", async (design) => {
    appearance.design = design;
    renderAccount();
    expect(await screen.findByDisplayValue("alex@example.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Change password" }));
    expect(document.querySelector('input[name="currentPassword"]')).toBeInTheDocument();
    expect(screen.queryByDisplayValue("alex@example.com")).not.toBeInTheDocument();
  });

  it("has no Telegram identity block and never writes Telegram fields", async () => {
    renderAccount();
    await screen.findByDisplayValue("alex@example.com");
    expect(screen.queryByText("Telegram identity")).not.toBeInTheDocument();
    expect(screen.queryByText("@alex")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(vi.mocked(accountApi.updateMe).mock.calls[0]?.[0]).toStrictEqual({
        name: "Alex",
        email: "alex@example.com",
        avatarIconId: null,
      }),
    );
  });

  it("renders the complete profile workflow in Russian", async () => {
    renderAccount("ru");

    expect(await screen.findByText("Мой профиль")).toBeInTheDocument();
    expect(screen.getByText("Личные данные и безопасность")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Сохранить изменения" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Изменить пароль" }));
    expect(screen.getByText("Текущий пароль")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Обновить пароль" })).toBeInTheDocument();
  });

  it("keeps the profile focused on personal details without legacy finance fields", async () => {
    renderAccount();
    expect(await screen.findByDisplayValue("alex@example.com")).toBeInTheDocument();
    expect(screen.queryByText("Sales commission")).not.toBeInTheDocument();
    expect(
      screen.queryByText("My earnings and investments"),
    ).not.toBeInTheDocument();
  });

  it("shows a recoverable Russian error when the profile cannot load", async () => {
    vi.mocked(accountApi.me).mockRejectedValue(
      new Error("database unavailable"),
    );
    renderAccount("ru");

    expect(
      await screen.findByText("Не удалось загрузить профиль."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(accountApi.me).toHaveBeenCalledTimes(2));
  });
});
