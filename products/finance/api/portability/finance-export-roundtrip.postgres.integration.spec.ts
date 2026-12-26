import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { TelegramBotDeliveryService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-delivery.service";
import { TelegramBotDeliveryWriterService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer";
import { TelegramBotRuntimeEnvironmentService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-environment.service";
import { TelegramBotRuntimeExecutionContext } from "@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-execution-context";
import { exportFinanceData } from "@consumer-finance/api/catalog/finance-portability";
import { FinanceImportService } from "@consumer-finance/api/portability/finance-import.service";
import { FinanceObligationTelegramPresenter } from "@consumer-finance/bot/finance-obligation-telegram.presenter";

const connection = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
(connection ? describe : describe.skip)(
  "Finance export and rollback on isolated PostgreSQL",
  () => {
    it("preserves the original payment account after the recurring payment account changes", async () => {
      const url = new URL(connection!);
      const scratchDatabase = /^\/finance_debt_qa_[a-zA-Z0-9_]+$/.test(
        url.pathname,
      );
      const ciDatabase =
        process.env.CI === "true" && url.pathname === "/telegram_system_qa_ci";
      if (
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        !(scratchDatabase || ciDatabase)
      )
        throw new Error("Requires an isolated localhost scratch database");
      const db = new PrismaClient({
        adapter: new PrismaPg({ connectionString: connection! }),
      });
      let workspaceId: string | undefined;
      let profileId: string | undefined;
      try {
        const marker = randomUUID();
        const workspace = await db.workspace.create({
          data: { name: marker, primaryCurrency: "USD", timezone: "UTC" },
        });
        workspaceId = workspace.id;
        const bot = await db.telegramBotIntegration.create({
          data: { workspaceId: workspace.id, label: "QA" },
        });
        const user = await db.telegramBotUser.create({
          data: {
            workspaceId: workspace.id,
            botIntegrationId: bot.id,
            telegramUserId: marker,
          },
        });
        const profile = await db.financeProfile.create({
          data: {
            botIntegrationId: bot.id,
            telegramBotUserId: user.id,
            defaultCurrency: "USD",
            timezone: "UTC",
          },
        });
        profileId = profile.id;
        const oldAccount = await db.financeAccount.create({
          data: {
            profileId: profile.id,
            name: "Old",
            type: "CASH",
            currency: "USD",
          },
        });
        const newAccount = await db.financeAccount.create({
          data: {
            profileId: profile.id,
            name: "New",
            type: "CASH",
            currency: "USD",
          },
        });
        const occurredAt = new Date("2026-01-02T00:00:00.000Z");
        const transactionData = {
          profileId: profile.id,
          accountId: oldAccount.id,
          type: "EXPENSE" as const,
          amount: 5,
          economicAmount: 5,
          currency: "USD",
          amountInDefaultCurrency: 5,
          exchangeRateToDefault: 1,
          occurredAt,
        };
        const paymentTransaction = await db.financeTransaction.create({
          data: transactionData,
        });
        const payment = await db.financeRecurringPayment.create({
          data: {
            profileId: profile.id,
            accountId: newAccount.id,
            name: "Payment",
            amount: 5,
            currency: "USD",
            recurrence: "MONTHLY",
            anchorDay: 2,
            nextOccurrenceAt: new Date("2026-02-02T00:00:00.000Z"),
            scheduleTimezone: "UTC",
          },
        });
        await db.financeRecurringPaymentOccurrence.create({
          data: {
            profileId: profile.id,
            recurringPaymentId: payment.id,
            transactionId: paymentTransaction.id,
            configVersion: 1,
            scheduledFor: occurredAt,
            scheduledAmount: 5,
            paidAmount: 5,
            currency: "USD",
          },
        });
        const expense = await db.financeTransaction.create({
          data: {
            ...transactionData,
            economicAmount: 3,
            occurredAt: new Date("2026-01-03T00:00:00.000Z"),
          },
        });
        const debt = await db.financeDebt.create({
          data: {
            profileId: profile.id,
            accountId: oldAccount.id,
            direction: "OWED_TO_ME",
            name: "Debt",
            amount: 12,
            currency: "USD",
            dueAt: new Date("2027-01-01T00:00:00.000Z"),
            scheduleTimezone: "UTC",
            version: 2,
          },
        });
        await db.financeDebtGrowth.create({
          data: {
            profileId: profile.id,
            debtId: debt.id,
            transactionId: expense.id,
            amount: 2,
            debtVersion: 2,
          },
        });
        const exported = await exportFinanceData(db as never, profile.id);
        const rate = {
          available: true,
          rate: 1,
          rateAt: occurredAt,
          stale: false,
        };
        const conversion = {
          prepareRateSource: async () => rate,
          prepareHistoricalRateSources: async (
            _workspace: string,
            dates: Date[],
          ) => new Map(dates.map((date) => [date.toISOString(), rate])),
        };
        const rates = { ensureCurrentRates: jest.fn(), ensureRates: jest.fn() };
        const runtime = new TelegramBotDeliveryService(
          db as never,
          undefined as never,
          undefined as never,
          new TelegramBotRuntimeEnvironmentService(),
          new TelegramBotRuntimeExecutionContext(),
          undefined as never,
        );
        const importer = new FinanceImportService(
          db as never,
          conversion as never,
          rates as never,
          new TelegramBotDeliveryWriterService(runtime),
          new FinanceObligationTelegramPresenter(),
        );
        const applied = await importer.import(
          profile.id,
          { ...exported, mode: "REPLACE" },
          () => undefined,
          new AbortController().signal,
        );
        async function history() {
          const rows = await db.financeRecurringPaymentOccurrence.findMany({
            where: { profileId: profile.id },
            include: {
              transaction: { include: { account: true } },
              recurringPayment: { include: { account: true } },
            },
          });
          return rows.map((row) => [
            row.transaction.account.name,
            row.recurringPayment.account.name,
            row.transaction.amount.toString(),
          ]);
        }
        expect(await history()).toEqual([["Old", "New", "5"]]);
        await importer.rollback(profile.id, applied.importId);
        expect(await history()).toEqual([["Old", "New", "5"]]);
      } finally {
        try {
          if (profileId) {
            await db.financeRecurringPaymentOccurrence.deleteMany({
              where: { profileId },
            });
            await db.financeDebtGrowth.deleteMany({ where: { profileId } });
            await db.financeDebtSettlementReceipt.deleteMany({
              where: { profileId },
            });
            await db.financeDebt.deleteMany({ where: { profileId } });
            await db.financeTransaction.deleteMany({ where: { profileId } });
          }
          if (workspaceId)
            await db.workspace.delete({ where: { id: workspaceId } });
        } finally {
          await db.$disconnect();
        }
      }
    });
  },
);
