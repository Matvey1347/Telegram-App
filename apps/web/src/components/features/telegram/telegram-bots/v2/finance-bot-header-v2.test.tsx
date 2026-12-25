import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { FinanceBotAdmin } from "../finance/finance-bot-admin";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));
vi.mock("@/providers/i18n-provider", () => ({ useOptionalI18n: () => ({ locale: "ru" }) }));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/navigation/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("../finance/finance-overview-section", () => ({
  FinanceOverviewSection: () => <div>overview section</div>,
}));

it("heads the analytics page with translated v2 tabs for every classic section", async () => {
  render(<FinanceBotAdmin botId="fin" environment="LOCAL" />);
  expect(screen.getByRole("heading", { name: "Аналитика бота" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Все боты" })).toHaveAttribute("href", "/telegram-bots");
  for (const name of ["Обзор", "Реклама и промо", "Монетизация", "Пользователи", "Интеграции"])
    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Обзор", pressed: true })).toBeInTheDocument();
  expect(screen.getByText("overview section")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Реклама и промо" }));
  expect(push).toHaveBeenCalledWith("/telegram-bots/fin/finance/ads?environment=LOCAL");
});
