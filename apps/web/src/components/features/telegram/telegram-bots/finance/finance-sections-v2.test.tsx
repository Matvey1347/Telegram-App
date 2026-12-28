import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { botBillingApi, financeAiConfigApi } from "@/lib/features/finance/bot-billing-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { FinanceIntegrationsSection } from "./finance-integrations-section";
import { FinanceMonetizationSection } from "./finance-monetization-section";
import { FinanceSubscribersSection } from "./finance-subscribers-section";

const look = vi.hoisted(() => ({ v2: true }));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => look.v2 }));

const price = { id: "m", isPublic: true, currency: "UAH", interval: "MONTH", intervalCount: 1, amountMinor: 9900, stripeSynced: ["TEST"] };
const users = [
  {
    id: "u", telegramUserId: "42", username: null, firstName: "Имя", lastName: null, lastInteractionAt: "2026-12-20T10:00:00.000Z",
    profile: { locale: "ru", defaultCurrency: "UAH", timezone: "Europe/Warsaw", onboardingCompleted: false },
    subscription: { status: "PAST_DUE", plan: null }, aiUsage: { requests: 3, estimatedCostMicros: 5000, unpricedRequests: 1 },
  },
];

beforeEach(() => {
  vi.restoreAllMocks();
  look.v2 = true;
  vi.spyOn(botBillingApi, "plans").mockResolvedValue([{ id: "p", code: "PRO", name: "Plus", isActive: true, prices: [price] }] as never);
  vi.spyOn(botBillingApi, "coupons").mockResolvedValue([{ id: "c", code: "DEMO", percentOff: 20, redemptionCount: 2, isActive: true }] as never);
  vi.spyOn(botBillingApi, "users").mockResolvedValue({ items: users, nextCursor: null } as never);
  vi.spyOn(botBillingApi, "providers").mockResolvedValue([{ provider: "STRIPE", mode: "LIVE", status: "CONNECTED", source: "WORKSPACE_DEFAULT", secretKeyConfigured: true }] as never);
  vi.spyOn(financeAiConfigApi, "get").mockResolvedValue({ source: "BOT_OVERRIDE", status: "INVALID" } as never);
});

const open = (section: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLocale="ru">{section}</I18nProvider>
    </QueryClientProvider>,
  );

it("speaks Russian in plans and coupons", async () => {
  open(<FinanceMonetizationSection botId="fin" />);
  expect(await screen.findByText("1 месяц")).toBeInTheDocument();
  expect(screen.getByText("LIVE · не синхронизирован")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Купоны" }));
  expect(screen.getByText(/DEMO · скидка 20% · использован: 2 · активен/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Создать купон" })).toBeDisabled();
});

it("speaks Russian in the users list and the support window", async () => {
  open(<FinanceSubscribersSection botId="fin" environment="LOCAL" />);
  expect(await screen.findByText(/последний визит 20\.12\.2026/)).toBeInTheDocument();
  expect(screen.getByText("Подписка · ждёт оплаты · знакомство не закончено")).toBeInTheDocument();
  expect(screen.getByText("AI за месяц · запросы: 3 · $0.0050 · без цены: 1")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Управлять: Имя" }));
  const support = screen.getByRole("dialog", { name: "Помощь · Имя" });
  for (const text of ["Подарить подписку", "Срок доступа", "Исправить профиль Groshly", "Начать знакомство заново"])
    expect(support).toHaveTextContent(text);
});

it("speaks Russian in integrations and says when the AI key is broken", async () => {
  open(<FinanceIntegrationsSection botId="fin" />);
  expect(await screen.findByText("Свой ключ API · нужно проверить")).toBeInTheDocument();
  expect(screen.getByText("Рабочий режим")).toBeInTheDocument();
  expect(screen.getAllByText("Из общих настроек").length).toBeGreaterThan(0);
  expect(document.body.textContent).not.toMatch(/Not configured|Needs attention|settings/);
});

it("speaks Russian in the classic sections too", async () => {
  look.v2 = false;
  open(<><FinanceSubscribersSection botId="fin" /><FinanceIntegrationsSection botId="fin" /></>);
  expect(await screen.findByText("Подписка · ждёт оплаты · знакомство не закончено")).toBeInTheDocument();
  expect(await screen.findByText("Свой ключ API · нужно проверить")).toBeInTheDocument();
});
