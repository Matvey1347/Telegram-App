import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { TelegramBotDeliveryService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-delivery.service";
import { TelegramBotDeliveryWriterService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer";
import { TelegramBotRuntimeEnvironmentService } from "@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-environment.service";
import { TelegramBotRuntimeExecutionContext } from "@api/domains/telegram/telegram-bots/core/telegram-bot-runtime-execution-context";
import { exportFinanceData } from "@consumer-finance/api/catalog/finance-portability";
import { FinanceCoreService } from "@consumer-finance/api/catalog/finance-core.service";
import { FinanceLedgerService } from "@consumer-finance/api/ledger/finance-ledger.service";
import { FinanceImportService } from "@consumer-finance/api/portability/finance-import.service";
import { decodeFinanceRollbackSnapshot, encodeFinanceRollbackSnapshot, financeRollbackContents } from "@consumer-finance/api/portability/finance-portability-history";
import { FinanceObligationTelegramPresenter } from "@consumer-finance/bot/finance-obligation-telegram.presenter";

const connection = process.env.FINANCE_DEBT_TEST_DATABASE_URL;
(connection ? describe : describe.skip)(
  "Finance export and rollback on isolated PostgreSQL",
  () => {
    it.each(['exact', 'legacy', 'legacy-raw', 'v1', 'keyless', 'broken', 'snapshot-type', 'archived', 'ambiguous', 'duplicate-current', 'missing', 'settings-archive', 'concurrent', 'concurrent-merchant', 'concurrent-rollback-merchant', 'concurrent-archive', 'concurrent-update', 'concurrent-create', 'concurrent-restore'])("preserves category preferences and recurring history: %s", async (caseName) => {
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
        const category = await db.financeCategory.create({
          data: { profileId: profile.id, name: "Groceries", type: "EXPENSE", ...(caseName === 'keyless' ? { key: 'groceries' } : {}) },
        });
        const incomeCategory = await db.financeCategory.create({
          data: { profileId: profile.id, name: "Income", type: "INCOME" },
        });
        const duplicateCurrent = caseName === 'duplicate-current' ? await db.financeCategory.create({
          data: { profileId: profile.id, name: 'Groceries', type: 'EXPENSE' },
        }) : null;
        const otherCategory = caseName.startsWith('concurrent') ? await db.financeCategory.create({
          data: { profileId: profile.id, name: 'Other', type: 'EXPENSE', ...(caseName === 'concurrent-restore' ? { archivedAt: new Date('2026-01-03T00:00:00Z') } : {}) },
        }) : null;
        await db.financeProfile.update({
          where: { id: profile.id },
          data: { defaultExpenseCategoryId: category.id, defaultIncomeCategoryId: incomeCategory.id },
        });
        await db.financeMerchantMapping.create({
          data: { profileId: profile.id, merchantNormalized: "synthetic merchant", categoryId: category.id },
        });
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
            emoji: "![📆](tg://emoji?id=5368324170671202286)",
            version: 2,
            amount: 5,
            currency: "USD",
            recurrence: "MONTHLY",
            anchorDay: 31,
            nextOccurrenceAt: new Date("2026-02-28T00:00:00.000Z"),
            scheduleTimezone: "UTC",
          },
        });
        await db.financeRecurringPaymentRevision.createMany({ data: [1, 2].map((version) => ({
          recurringPaymentId: payment.id, version, kind: version === 1 ? "CREATED" as const : "UPDATED" as const,
          name: version === 1 ? "Original" : "Payment", amount: version === 1 ? 7 : 5, currency: "USD",
          accountId: version === 1 ? oldAccount.id : newAccount.id, accountName: version === 1 ? "Old" : "New", accountEmoji: "x".repeat(600),
          recurrence: "MONTHLY" as const, anchorDay: 31, nextOccurrenceAt: new Date("2026-02-28T00:00:00.000Z"),
          scheduleTimezone: "UTC", necessity: "UNSPECIFIED" as const, status: "ACTIVE" as const,
          effectiveAt: new Date(`2026-01-0${version}T00:00:00.000Z`),
        })) });
        await db.financeRecurringPaymentOccurrence.create({
          data: {
            profileId: profile.id,
            recurringPaymentId: payment.id,
            transactionId: paymentTransaction.id,
            configVersion: 2,
            scheduledFor: new Date("2026-01-31T00:00:00.000Z"),
            scheduledAmount: 7,
            paidAmount: 5,
            currency: "USD",
            advancesSchedule: false,
            confirmedAt: new Date("2026-01-04T00:00:00.000Z"),
            futureAmountAppliedAt: new Date("2026-01-05T00:00:00.000Z"),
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
        if (duplicateCurrent) exported.data.categories = exported.data.categories?.filter((row) => row.ref !== duplicateCurrent.id);
        if (caseName !== 'exact' && caseName !== 'broken') {
          exported.data.categories = exported.data.categories?.map(({ merchants: _merchants, isDefault: _isDefault, ...row }, index) => ({
            ...row, ref: `legacy-category-${index}`,
          }));
        }
        if (caseName === 'keyless') {
          exported.data.categories = exported.data.categories?.map((row) => row.name === 'Groceries' ? { ...row, key: undefined } : row);
        }
        if (caseName === 'archived') {
          exported.data.categories = exported.data.categories?.map((row) => row.name === 'Groceries' ? { ...row, archivedAt: '2026-01-03T00:00:00.000Z' } : row);
        }
        if (caseName === 'broken') await db.financeCategory.delete({ where: { id: category.id } });
        if (caseName === 'ambiguous') {
          const expense = exported.data.categories!.find((row) => row.name === 'Groceries')!;
          exported.data.categories!.push({ ...expense, ref: 'ambiguous-copy' });
        }
        if (caseName === 'missing') {
          exported.data.categories = exported.data.categories!.filter((row) => row.name !== 'Groceries');
        }
        const importDocument = caseName === 'v1' ? {
          ...exported,
          version: 1,
          data: Object.fromEntries(Object.entries(exported.data).filter(([key]) => !['debts', 'debtGrowths', 'debtSettlementHistory'].includes(key))),
        } : exported;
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
        if (caseName === 'settings-archive') {
          let resume!: () => void;
          let reached!: () => void;
          const paused = new Promise<void>((resolve) => { reached = resolve; });
          const proceed = new Promise<void>((resolve) => { resume = resolve; });
          const wrapped = new Proxy(db, { get(target, prop) {
            if (prop === '$transaction') return (fn: (tx: unknown) => unknown, options: unknown) => target.$transaction(async (tx) => {
              const profileModel = new Proxy(tx.financeProfile, { get(model, name) {
                if (name === 'update') return async (...args: Parameters<typeof model.update>) => {
                  reached(); await proceed; return model.update(...args);
                };
                return Reflect.get(model, name);
              } });
              return fn(new Proxy(tx, { get(client, name) { return name === 'financeProfile' ? profileModel : Reflect.get(client, name); } }));
            }, options as never);
            return Reflect.get(target, prop);
          } });
          const settings = new FinanceCoreService(wrapped as never).updateSettings(profile.id, {
            defaultCurrency: 'USD', timezone: 'UTC', defaultExpenseCategoryId: category.id,
          });
          await paused;
          const archiving = new FinanceCoreService(db as never).archiveCategory(profile.id, category.id);
          await new Promise((resolve) => setTimeout(resolve, 150));
          resume();
          await Promise.all([settings, archiving]);
          expect((await db.financeCategory.findUniqueOrThrow({ where: { id: category.id } })).archivedAt).not.toBeNull();
          expect((await db.financeProfile.findUniqueOrThrow({ where: { id: profile.id } })).defaultExpenseCategoryId).toBeNull();
          return;
        }
        if (caseName.startsWith('concurrent')) {
          let resume!: () => void;
          let reached!: () => void;
          const paused = new Promise<void>((resolve) => { reached = resolve; });
          const proceed = new Promise<void>((resolve) => { resume = resolve; });
          const wrapped = new Proxy(db, { get(target, prop) {
            if (prop === '$transaction') return (fn: (tx: unknown) => unknown, options: unknown) => target.$transaction(async (tx) => {
              const categories = new Proxy(tx.financeCategory, { get(model, name) {
                if (name === 'deleteMany') return async (...args: Parameters<typeof model.deleteMany>) => {
                  reached();
                  await proceed;
                  return model.deleteMany(...args);
                };
                return Reflect.get(model, name);
              } });
              return fn(new Proxy(tx, { get(client, name) {
                return name === 'financeCategory' ? categories : Reflect.get(client, name);
              } }));
            }, options as never);
            return Reflect.get(target, prop);
          } });
          const racingImporter = new FinanceImportService(wrapped as never, conversion as never, rates as never,
            new TelegramBotDeliveryWriterService(runtime), new FinanceObligationTelegramPresenter());
          const previous = caseName === 'concurrent-rollback-merchant'
            ? await importer.import(profile.id, { ...exported, mode: 'REPLACE' }, () => undefined, new AbortController().signal)
            : null;
          const accountForWrite = previous ? await db.financeAccount.findFirstOrThrow({ where: { profileId: profile.id, name: 'Old' } }) : oldAccount;
          const categoryForWrite = previous ? await db.financeCategory.findFirstOrThrow({ where: { profileId: profile.id, name: 'Other' } }) : otherCategory!;
          const importing = previous ? racingImporter.rollback(profile.id, previous.importId)
            : racingImporter.import(profile.id, { ...exported, mode: 'REPLACE' }, () => undefined, new AbortController().signal);
          await paused;
          const settings = caseName === 'concurrent' ? new FinanceCoreService(db as never).updateSettings(profile.id, {
            defaultCurrency: 'USD', timezone: 'UTC', defaultExpenseCategoryId: otherCategory!.id,
          }) : caseName === 'concurrent-archive' ? new FinanceCoreService(db as never).archiveCategory(profile.id, category.id)
            : caseName === 'concurrent-create' ? new FinanceCoreService(db as never).createCategory(profile.id, { name: 'New category', type: 'EXPENSE' })
            : caseName === 'concurrent-restore' ? new FinanceCoreService(db as never).restoreCategory(profile.id, otherCategory!.id)
            : caseName === 'concurrent-update' ? new FinanceCoreService(db as never).updateCategory(profile.id, category.id, { name: 'Updated', type: 'EXPENSE' }) : new FinanceLedgerService(db as never).createTransaction(
            { id: profile.id, workspaceId: workspace.id, defaultCurrency: 'USD', timezone: 'UTC' },
            { accountId: accountForWrite.id, categoryId: categoryForWrite.id, type: 'EXPENSE', amount: '1', occurredAt: occurredAt.toISOString(), merchantDisplay: 'racing merchant' },
          );
          const outcome = settings.then(() => null, (error: unknown) => error);
          const attempts = [outcome];
          if (caseName === 'concurrent') {
            for (let index = 0; index < 11; index++) {
              attempts.push(new FinanceCoreService(db as never).updateSettings(profile.id, {
                defaultCurrency: 'USD', timezone: 'UTC', defaultExpenseCategoryId: otherCategory!.id,
              }).then(() => null, (error: unknown) => error));
            }
          }
          const unrelatedRead = db.workspace.count({ where: { id: workspace.id } });
          let writeError: unknown;
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            writeError = await Promise.race([
              Promise.all([Promise.all(attempts), unrelatedRead]),
              new Promise((resolve) => { timeout = setTimeout(() => resolve('timed out'), 4_000); }),
            ]);
            expect(writeError).toEqual([attempts.map(() => expect.objectContaining({ status: 409, response: expect.objectContaining({ code: 'FINANCE_IMPORT_IN_PROGRESS' }) })), 1]);
          } finally {
            if (timeout) clearTimeout(timeout);
            resume();
            await importing;
          }
          const current = await db.financeProfile.findUniqueOrThrow({ where: { id: profile.id } });
          expect(await db.financeCategory.count({ where: { id: current.defaultExpenseCategoryId!, profileId: profile.id } })).toBe(1);
          if (caseName === 'concurrent-update') {
            expect((await db.financeCategory.findUniqueOrThrow({ where: { id: category.id } })).name).toBe('Groceries');
          }
          const mapping = await db.financeMerchantMapping.findFirst({ where: { profileId: profile.id, merchantNormalized: 'racing merchant' } });
          if (mapping) expect(await db.financeCategory.count({ where: { id: mapping.categoryId, profileId: profile.id } })).toBe(1);
          return;
        }
        if (caseName === 'ambiguous' || caseName === 'duplicate-current' || caseName === 'missing' || caseName === 'archived') {
          await expect(importer.import(
            profile.id, { ...exported, mode: 'REPLACE' }, () => undefined, new AbortController().signal,
          )).rejects.toMatchObject({ status: 409 });
          expect(await db.financeMerchantMapping.count({ where: { profileId: profile.id, categoryId: category.id } })).toBe(1);
          expect(await db.financeCategory.count({ where: { profileId: profile.id } })).toBe(caseName === 'duplicate-current' ? 3 : 2);
          const unchanged = await db.financeProfile.findUniqueOrThrow({ where: { id: profile.id } });
          expect(unchanged.defaultExpenseCategoryId).toBe(category.id);
          expect(unchanged.defaultIncomeCategoryId).toBe(incomeCategory.id);
          expect(await db.financeTransaction.count({ where: { profileId: profile.id } })).toBe(2);
          expect(await db.financeDebtGrowth.count({ where: { profileId: profile.id } })).toBe(1);
          return;
        }
        const applied = await importer.import(
          profile.id,
          { ...importDocument, mode: "REPLACE" },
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
            row.scheduledFor.toISOString(),
            row.scheduledAmount.toString(),
            row.paidAmount.toString(),
            row.currency,
            row.configVersion,
            row.advancesSchedule,
            row.confirmedAt.toISOString(),
            row.futureAmountAppliedAt?.toISOString(),
          ]);
        }
        async function categoryPreferences() {
          const mapping = await db.financeMerchantMapping.findFirst({ where: { profileId: profile.id, merchantNormalized: "synthetic merchant" } });
          const currentProfile = await db.financeProfile.findUniqueOrThrow({ where: { id: profile.id } });
          const restoredCategory = await db.financeCategory.findFirstOrThrow({ where: { profileId: profile.id, name: "Groceries" } });
          const restoredIncome = await db.financeCategory.findFirstOrThrow({ where: { profileId: profile.id, name: "Income" } });
          return { mappingIsValid: mapping?.categoryId === restoredCategory.id, defaultIsValid: currentProfile.defaultExpenseCategoryId === restoredCategory.id, incomeDefaultIsValid: currentProfile.defaultIncomeCategoryId === restoredIncome.id };
        }
        async function revisions() {
          const current = await db.financeRecurringPayment.findFirstOrThrow({ where: { profileId: profile.id }, include: { revisions: { orderBy: { version: "asc" } } } });
          const accounts = await db.financeAccount.findMany({ where: { profileId: profile.id } });
          return [current.version, current.emoji, current.revisions.map((revision) => [revision.version, revision.kind, revision.name, revision.amount.toString(), revision.accountName, revision.effectiveAt.toISOString(), accounts.find((account) => account.id === revision.accountId)?.name, revision.accountEmoji])];
        }
        expect(await history()).toEqual([["Old", "New", "5", "2026-01-31T00:00:00.000Z", "7", "5", "USD", 2, false, "2026-01-04T00:00:00.000Z", "2026-01-05T00:00:00.000Z"]]);
        expect(await revisions()).toEqual([2, "![📆](tg://emoji?id=5368324170671202286)", [[1, "CREATED", "Original", "7", "Old", "2026-01-01T00:00:00.000Z", "Old", "x".repeat(600)], [2, "UPDATED", "Payment", "5", "New", "2026-01-02T00:00:00.000Z", "New", "x".repeat(600)]]]);
        expect((await db.financeRecurringPayment.findFirstOrThrow({ where: { profileId: profile.id } })).anchorDay).toBe(31);
        expect(await categoryPreferences()).toEqual({ mappingIsValid: true, defaultIsValid: true, incomeDefaultIsValid: true });
        if (caseName === 'broken') {
          const restored = await importer.rollback(profile.id, applied.importId);
          expect(restored.warnings).toContain('The restored snapshot contains category preferences that were already broken.');
          expect((await db.financeProfile.findUniqueOrThrow({ where: { id: profile.id } })).defaultExpenseCategoryId).toBe(category.id);
          expect(await db.financeMerchantMapping.count({ where: { profileId: profile.id, categoryId: category.id } })).toBe(1);
          expect(await db.financeCategory.count({ where: { id: category.id } })).toBe(0);
          return;
        }
        if (caseName === 'legacy' || caseName === 'legacy-raw') {
          const receipt = await db.financeDataImportReceipt.findUniqueOrThrow({ where: { id: applied.importId } });
          const stored = financeRollbackContents(await decodeFinanceRollbackSnapshot(receipt.rollbackSnapshot!));
          const legacy = await encodeFinanceRollbackSnapshot(stored.document as never, caseName === 'legacy-raw' ? undefined : stored.commandProof);
          await db.financeDataImportReceipt.update({ where: { id: applied.importId }, data: { rollbackSnapshot: Buffer.from(legacy) } });
        }
        if (caseName === 'exact') {
          const later = await db.financeCategory.create({ data: { profileId: profile.id, name: 'Later', type: 'EXPENSE' } });
          await db.financeMerchantMapping.updateMany({ where: { profileId: profile.id }, data: { categoryId: later.id } });
          await db.financeProfile.update({ where: { id: profile.id }, data: { defaultExpenseCategoryId: later.id } });
        }
        if (caseName === 'snapshot-type') {
          await db.financeCategory.update({ where: { id: category.id }, data: { type: 'INCOME' } });
        }
        await importer.rollback(profile.id, applied.importId);
        expect(await history()).toEqual([["Old", "New", "5", "2026-01-31T00:00:00.000Z", "7", "5", "USD", 2, false, "2026-01-04T00:00:00.000Z", "2026-01-05T00:00:00.000Z"]]);
        expect(await revisions()).toEqual([2, "![📆](tg://emoji?id=5368324170671202286)", [[1, "CREATED", "Original", "7", "Old", "2026-01-01T00:00:00.000Z", "Old", "x".repeat(600)], [2, "UPDATED", "Payment", "5", "New", "2026-01-02T00:00:00.000Z", "New", "x".repeat(600)]]]);
        expect((await db.financeRecurringPayment.findFirstOrThrow({ where: { profileId: profile.id } })).anchorDay).toBe(31);
        expect(await categoryPreferences()).toEqual({ mappingIsValid: true, defaultIsValid: true, incomeDefaultIsValid: true });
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
    }, 20_000);
  },
);
