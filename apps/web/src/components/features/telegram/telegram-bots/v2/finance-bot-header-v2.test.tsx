import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { FinanceBotAdmin } from "../finance/finance-bot-admin";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/telegram-bots" }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/navigation/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("./finance-overview-v2", () => ({
  FinanceOverviewV2: () => <div>overview section</div>,
}));

it("heads the analytics page with translated v2 tabs for every section", async () => {
  render(<I18nProvider initialLocale="ru"><FinanceBotAdmin botId="fin" environment="LOCAL" /></I18nProvider>);
  expect(screen.getByRole("heading", { name: "Groshly" })).toBeInTheDocument();
  expect(screen.getByText("Локальная версия")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Все боты" })).toHaveAttribute("href", "/telegram-bots");
  for (const name of ["Обзор", "Реклама", "Монетизация", "Пользователи", "Интеграции"])
    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Обзор", pressed: true })).toBeInTheDocument();
  expect(await screen.findByText("overview section")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Реклама" }));
  expect(push).toHaveBeenCalledWith("/telegram-bots/fin/finance/ads?environment=LOCAL");
});
