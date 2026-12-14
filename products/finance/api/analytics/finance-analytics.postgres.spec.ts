import { Prisma } from "@prisma/client";
import { Client } from "pg";
import { FinanceAnalyticsService } from "@consumer-finance/api/analytics/finance-analytics.service";

const testDatabase = process.env.FINANCE_ANALYTICS_TEST_DATABASE_URL;

(testDatabase ? describe : describe.skip)(
  "Finance category analytics (PostgreSQL)",
  () => {
    it("attributes only economic spend, conserves money and falls back for older rows", async () => {
      const db = new Client({ connectionString: testDatabase });
      await db.connect();
      try {
        await db.query(`
        CREATE TEMP TABLE "FinanceTransaction" (
          id text, "profileId" text, "type" text, "purpose" text DEFAULT 'ORDINARY',
          "categoryId" text DEFAULT 'food', "amount" numeric, "economicAmount" numeric,
          "currency" text, "valuationCurrency" text DEFAULT 'USD',
          "amountInValuationCurrency" numeric, "economicAmountInValuationCurrency" numeric,
          "accountId" text, "necessity" text DEFAULT 'UNSPECIFIED',
          "occurredAt" timestamp DEFAULT '2026-08-03', "deletedAt" timestamp
        );
        CREATE TEMP TABLE "FinanceTransactionItem" (
          id text, "transactionId" text, "categoryId" text, "totalAmount" numeric,
          "currency" text DEFAULT 'USD', "createdAt" timestamp DEFAULT '2026-08-03'
        );
        CREATE TEMP TABLE "FinanceCategory" (id text, "profileId" text, name text, key text);
        CREATE TEMP TABLE "FinanceAccount" (id text, name text, emoji text, type text);
        CREATE TEMP TABLE "FinanceRecurringPaymentOccurrence" (id text, "transactionId" text);
        CREATE TEMP TABLE "FinanceSavingsMovement" (
          "profileId" text, "occurredAt" timestamp, kind text, amount numeric,
          currency text, "valuationCurrency" text, "amountInValuationCurrency" numeric
        );
        INSERT INTO "FinanceCategory" VALUES
          ('food', 'profile', 'Food', 'food'), ('home', 'profile', 'Home', 'home'),
          ('travel', 'profile', 'Travel', 'travel');
        INSERT INTO "FinanceTransaction" (id, "profileId", "type", "amount", "economicAmount",
          "currency", "amountInValuationCurrency", "economicAmountInValuationCurrency") VALUES
          ('split', 'profile', 'EXPENSE', 100, 100, 'USD', 100, 100),
          ('shared', 'profile', 'EXPENSE', 9, 6, 'EUR', 12, 8),
          ('tiny', 'profile', 'EXPENSE', 3, 0.000000000000000000000000000001, 'USD', 3, 1e-30),
          ('old', 'profile', 'EXPENSE', 3, 3, 'USD', 3, 3),
          ('single', 'profile', 'EXPENSE', 1, 1, 'USD', 1, 1),
          ('partial', 'profile', 'EXPENSE', 5, 5, 'USD', 5, 5),
          ('legacy', 'profile', 'EXPENSE', 90, 90, 'USD', NULL, NULL),
          ('other-profile', 'other', 'EXPENSE', 90, 90, 'USD', 90, 90);
        INSERT INTO "FinanceTransactionItem" (id, "transactionId", "categoryId", "totalAmount") VALUES
          ('a', 'split', 'food', 33.34), ('b', 'split', 'home', 33.33), ('c', 'split', 'travel', 33.33),
          ('a', 'shared', 'home', 3), ('b', 'shared', NULL, 6),
          ('a', 'tiny', 'food', 1), ('b', 'tiny', 'home', 1), ('c', 'tiny', 'tiny', 1),
          ('a', 'partial', 'home', 1), ('b', 'partial', 'travel', 2),
          ('a', 'old', 'home', 1), ('b', 'old', 'travel', 2);
        UPDATE "FinanceTransactionItem" SET "currency" = 'EUR'
          WHERE "transactionId" = 'shared' OR ("transactionId" = 'old' AND id = 'a');
        INSERT INTO "FinanceCategory" VALUES ('tiny', 'profile', 'Tiny', 'tiny');
      `);
        let pending = Promise.resolve();
        const service = new FinanceAnalyticsService(
          {
            $queryRaw: async (sql: Prisma.Sql) => {
              const query = pending.then(() => db.query(sql.text, sql.values));
              pending = query.then(
                () => undefined,
                () => undefined,
              );
              return (await query).rows;
            },
          } as never,
          {
            getRateMetadata: async () => ({ available: true, rate: 2 }),
          } as never,
        );
        const profile = {
          id: "profile",
          defaultCurrency: "USD",
          timezone: "UTC",
        };
        const period = {
          period: "CUSTOM",
          from: "2026-08-01T00:00:00.000Z",
          to: "2026-09-01T00:00:00.000Z",
        } as const;
        const dashboard = (context: typeof profile) =>
          service.dashboard(
            context,
            new Date(period.from),
            new Date(period.to),
          );

        const report = await service.analytics(profile, period);

        expect(report.summary.expenses).toBe("117");
        expect(report.legacyFallback).toEqual(
          expect.objectContaining({ transactionCount: 1 }),
        );
        expect(
          report.expensesByCategory.map(({ categoryId, amount }) => [
            categoryId,
            amount,
          ]),
        ).toEqual([
          ["food", "42.34"],
          ["home", "36"],
          ["travel", "33.33"],
          [null, "5.33"],
          ["tiny", "1e-30"],
        ]);
        expect(await dashboard(profile)).toMatchObject({
          summary: { expenses: "117" },
          expensesByCategory: report.expensesByCategory,
        });

        const eurProfile = {
          ...profile,
          defaultCurrency: "EUR",
          workspaceId: "workspace",
        };
        const eurReport = await service.analytics(eurProfile, period);
        expect(await dashboard(eurProfile)).toMatchObject({
          summary: { expenses: "224" },
          expensesByCategory: eurReport.expensesByCategory,
        });

        await db.query(`
          INSERT INTO "FinanceTransaction" (id, "profileId", "type", "categoryId", "amount",
            "economicAmount", "currency", "amountInValuationCurrency", "economicAmountInValuationCurrency")
          SELECT 'extra-' || n, 'profile', 'EXPENSE', 'extra-' || n, 2, 2, 'USD', 2, 2
          FROM generate_series(1, 401) n;
          INSERT INTO "FinanceTransaction" (id, "profileId", "type", "purpose", "amount",
            "economicAmount", "currency", "amountInValuationCurrency", "economicAmountInValuationCurrency")
          VALUES ('investment', 'profile', 'EXPENSE', 'INVESTMENT_CONTRIBUTION', 7, 0, 'USD', 7, 0);
        `);
        const cappedReport = await service.analytics(profile, period);
        expect(cappedReport.expensesByCategory).toHaveLength(400);
        expect(await dashboard(profile)).toMatchObject({
          summary: { expenses: "919", invested: "7" },
          expensesByCategory: cappedReport.expensesByCategory,
        });
      } finally {
        await db.end();
      }
    });
  },
);
