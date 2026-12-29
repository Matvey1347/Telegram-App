import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BotBillingOverviewView } from "@telegram-system/shared";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { I18nProvider } from "@/providers/i18n-provider";
import { FinanceOverviewV2 } from "./finance-overview-v2";

const aiUsage = { periodStart: "2026-12-01T00:00:00.000Z", requests: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, estimatedCostMicros: 0, unpricedRequests: 0, byModel: [], byUser: [] };
const overview = {
  analytics: {
    registeredUsers: 40, paidUsers: 10, grantedUsers: 3, activeSubscriptions: 8, failedPayments: 2, freeUsers: 27, canceled: 4, monthly: 6, yearly: 5,
    mrr: [{ currency: "USD", amountMinor: 12300 }], collectedRevenue: [], conversionRate: 25,
  },
  aiUsage,
  recentActivity: [
    { id: "a", type: "PAYMENT_FAILED", occurredAt: "2026-12-20T10:00:00.000Z", subscriptionId: null, amountMinor: 500, currency: "USD", subscriber: null, plan: { id: "p", name: "Plus" } },
  ],
} as unknown as BotBillingOverviewView;

function open(data: BotBillingOverviewView, locale: "en" | "ru" = "ru") {
  const read = vi.spyOn(botBillingApi, "overview").mockResolvedValue(data);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLocale={locale}><FinanceOverviewV2 botId="fin" environment="LOCAL" /></I18nProvider>
    </QueryClientProvider>,
  );
  return read;
}
const text = async (name: string) => (await screen.findByRole("region", { name })).textContent;

beforeEach(() => vi.restoreAllMocks());

it("shows every number of the classic overview in Russian", async () => {
  const read = open(overview);
  expect(await text("Пользователи и оплаты")).toContain("Зарегистрировано40Оплатили10Конверсия25.0%Неудачные платежи2");
  expect(await text("Подписки")).toContain("Активные8На месяц6На год5Отменённые4Доступ выдан вручную3Без подписки27");
  expect(await text("Регулярный доход в месяц")).toMatch(/USD.*123/);
  expect(await text("Получено")).toContain("Платежей пока нет.");
  expect(await text("Последние события")).toMatch(/Платёж не прошёл · Plus20\/?\.?12/);
  expect(read).toHaveBeenCalledWith("fin", "LOCAL");
});

it("never shows an unknown AI cost as zero", async () => {
  open({ ...overview, aiUsage: { ...aiUsage, requests: 3, unpricedRequests: 3, inputTokens: 1200, outputTokens: 100,
    byModel: [{ model: "model-a", requests: 3, inputTokens: 1200, outputTokens: 100, estimatedCostMicros: null }],
    byUser: [{ telegramBotUserId: "u", telegramUserId: "42", username: null, firstName: "Demo", planName: null, requests: 3, estimatedCostMicros: 5000 }] } }, "en");
  const usage = await screen.findByRole("region", { name: "AI usage this month" });
  expect(within(usage).getByText("Cost").nextSibling).toHaveTextContent("—");
  expect(usage).toHaveTextContent("not included in the cost: 3");
  expect(usage).toHaveTextContent("model-aRequests: 3 · tokens: 1,300—");
  expect(usage).toHaveTextContent("DemoFree · requests: 3 · Telegram 42$0.0050");
});

it("says when AI was last used instead of a row of zeros", async () => {
  open({ ...overview, aiUsage: { ...aiUsage, lastRecordedAt: "2026-11-05T10:00:00.000Z" } });
  expect(await text("Расход AI за месяц")).toContain("В этом месяце запросов к AI не было. Последний запрос: 05.11.2026.");
});
