import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import { FinanceBotAdmin } from "../finance/finance-bot-admin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/telegram-bots" }));
vi.mock("@/components/layout/v2/section-tabs", async (original) => ({
  ...(await original<typeof import("@/components/layout/v2/section-tabs")>()),
  useIsV2: () => true,
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/navigation/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("./finance-overview-v2", () => ({
  FinanceOverviewV2: () => <div>overview section</div>,
}));

it("heads the analytics page with translated v2 tabs for every section", async () => {
  render(<I18nProvider initialLocale="ru"><FinanceBotAdmin botId="fin" environment="LOCAL" /></I18nProvider>);
  expect(screen.getByRole("heading", { name: "Groshly" })).toBeInTheDocument();
  expect(screen.getByText("Локальная версия")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Все боты" })).toHaveAttribute("href", "/telegram-bots");
  for (const [name, id] of [["Обзор", "overview"], ["Реклама", "ads"], ["Монетизация", "monetization"], ["Пользователи", "users"], ["Интеграции", "integrations"]])
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", `/telegram-bots/fin/finance/${id}?environment=LOCAL`);
  // The strip scrolls to the current section by this mark, so on a phone it is never out of sight.
  expect(screen.getByRole("link", { name: "Обзор" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByText("overview section")).toBeInTheDocument();
});
