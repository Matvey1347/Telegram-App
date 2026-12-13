import type {
  ConsumerFinanceApplyOccurrenceAmountInput,
  ConsumerFinanceDebt,
  ConsumerFinanceDebtInput,
  ConsumerFinanceDebtPage,
  ConsumerFinanceDebtQuery,
  ConsumerFinanceDebtSettlement,
  ConsumerFinanceDebtSettlementInput,
  ConsumerFinanceSharedExpense,
  ConsumerFinanceSharedExpenseInput,
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
  ConsumerFinanceRegularPaymentConfirmInput,
  ConsumerFinanceRegularPaymentInput,
  ConsumerFinanceRegularPaymentPage,
  ConsumerFinanceRegularPaymentQuery,
  ConsumerFinanceRegularPaymentRevisionPage,
} from "@telegram-system/shared";
import {
  consumerFinanceHttp,
  consumerFinanceRoot,
  consumerRequest,
} from "@consumer-finance/web/lib/api/consumer-finance-http";

export const consumerFinanceObligationsApi = {
  debts: async (botId: string, query: ConsumerFinanceDebtQuery) =>
    (
      await consumerFinanceHttp.get<ConsumerFinanceDebtPage>(
        `${consumerFinanceRoot(botId)}/debts`,
        consumerRequest({ params: query }),
      )
    ).data,
  createDebt: async (botId: string, input: ConsumerFinanceDebtInput) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceDebt>(
        `${consumerFinanceRoot(botId)}/debts`,
        input,
        consumerRequest(),
      )
    ).data,
  updateDebt: async (
    botId: string,
    id: string,
    input: ConsumerFinanceDebtInput,
  ) =>
    (
      await consumerFinanceHttp.patch<ConsumerFinanceDebt>(
        `${consumerFinanceRoot(botId)}/debts/${id}`,
        input,
        consumerRequest(),
      )
    ).data,
  deleteDebt: async (botId: string, id: string) =>
    (
      await consumerFinanceHttp.delete<{ deleted: true }>(
        `${consumerFinanceRoot(botId)}/debts/${id}`,
        consumerRequest(),
      )
    ).data,
  settleDebt: async (
    botId: string,
    id: string,
    input: ConsumerFinanceDebtSettlementInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceDebtSettlement>(
        `${consumerFinanceRoot(botId)}/debts/${id}/settle`,
        input,
        consumerRequest(),
      )
    ).data,
  createSharedExpense: async (
    botId: string,
    input: ConsumerFinanceSharedExpenseInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceSharedExpense>(
        `${consumerFinanceRoot(botId)}/debts/shared-expense`,
        input,
        consumerRequest(),
      )
    ).data,
  convertSharedExpense: async (
    botId: string,
    transactionId: string,
    input: ConsumerFinanceSharedExpenseInput,
  ) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceSharedExpense>(
        `${consumerFinanceRoot(botId)}/debts/shared-expense/${encodeURIComponent(transactionId)}`,
        input,
        consumerRequest(),
      )
    ).data,
  deleteSharedExpense: (botId: string, debtId: string, transactionId: string) =>
    consumerFinanceHttp.delete(
      `${consumerFinanceRoot(botId)}/debts/${debtId}/shared-expenses/${transactionId}`,
      consumerRequest(),
    ),
