import { consumerFinanceProfileApi } from "@consumer-finance/web/lib/api/consumer-finance-profile-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import type {
  ConsumerFinanceDebtInput,
  ConsumerFinanceRegularPaymentInput,
  ConsumerFinanceSettingsInput,
  ConsumerFinanceHistoryPage,
  ConsumerFinanceTransferPage,
  ConsumerFinanceStartup,
} from "@telegram-system/shared";
import type { DebtSettlementCommand } from "@consumer-finance/web/lib/obligations/debt-settlement-command";
import { groshlySnapshot } from "./snapshot";
import type { GroshlyReadModel } from "./use-read-model";

export function groshlyDebtInput(
  values: Record<string, unknown>,
): ConsumerFinanceDebtInput {
  return {
    direction: values.direction === "owe" ? "I_OWE" : "OWED_TO_ME",
    name: String(values.name ?? "").trim(),
    emoji: values.emoji == null ? null : String(values.emoji),
    amount: String(values.amount ?? ""),
    accountId: String(values.accountId ?? ""),
    recordTransaction: values.recordTransaction !== false,
    dueDate: String(values.due ?? new Date().toISOString().slice(0, 10)),
    ...(values.notes ? { note: String(values.notes) } : {}),
  };
}

export function groshlyPlanningActions(botId: string, model: GroshlyReadModel) {
  const {
    financeData,
    groshlyReadKey,
    historyKey,
    transferHistoryKey,
    obligationsKey,
    obligations,
    queryClient,
    refreshSnapshot,
  } = model;

  const saveRegularPayment = async ({
    id,
    values,
  }: {
    id?: string;
    values: {
      accountId: string;
      amount: string | number;
      categoryId?: string | null;
      emoji?: string | null;
      interval?: string;
      intervalCount?: string | number;
      necessity?: string;
      next: string;
      notes?: string | null;
      title: string;
    };
  }) => {
    const input: ConsumerFinanceRegularPaymentInput = {
      name: values.title.trim(),
      emoji: values.emoji,
      amount: String(values.amount),
      accountId: values.accountId,
      categoryId: values.categoryId || null,
      recurrence: String(
        values.interval || "monthly",
      ).toUpperCase() as ConsumerFinanceRegularPaymentInput["recurrence"],
      intervalCount: Math.max(1, Number(values.intervalCount) || 1),
      nextPaymentDate: values.next,
      note: values.notes || null,
      necessity:
        values.necessity === "essential"
          ? "REQUIRED"
          : values.necessity === "desired"
            ? "DISCRETIONARY"
            : "UNSPECIFIED",
    };
    if (id)
      await consumerFinanceObligationsApi.updateRegularPayment(
        botId,
        id,
        input,
      );
    else await consumerFinanceObligationsApi.createRegularPayment(botId, input);
    return refreshSnapshot();
  };
  const changeRegularPayment = async ({
    id,
    action,
  }: {
    id: string;
    action: "pause" | "resume" | "cancel";
  }) => {
    if (action === "pause")
      await consumerFinanceObligationsApi.pauseRegularPayment(botId, id);
    else if (action === "resume")
      await consumerFinanceObligationsApi.resumeRegularPayment(botId, id);
    else await consumerFinanceObligationsApi.cancelRegularPayment(botId, id);
    return refreshSnapshot();
  };
  const saveDebt = async ({
    id,
    values,
  }: {
    id?: string;
    values: Record<string, unknown>;
  }) => {
    const input = groshlyDebtInput(values);
    if (id) await consumerFinanceObligationsApi.updateDebt(botId, id, input);
    else await consumerFinanceObligationsApi.createDebt(botId, input);
    return refreshSnapshot();
  };
  const deleteDebt = async (id: string) => {
    await consumerFinanceObligationsApi.deleteDebt(botId, id);
    return refreshSnapshot();
  };
  const settleDebt = async ({ id, offset, ...input }: DebtSettlementCommand) => {
    if (offset)
      await consumerFinanceObligationsApi.offsetDebt(botId, id, {
        ...offset,
        clientCommandId: input.clientCommandId,
        amount: input.amount,
      });
    else await consumerFinanceObligationsApi.settleDebt(botId, id, input);
    try {
      return await refreshSnapshot();
    } catch {
      // The write may be committed even if the subsequent read fails.
      throw new Error("Debt settlement snapshot could not be refreshed");
    }
  };
  const saveSettings = async (
    changes: Partial<ConsumerFinanceSettingsInput>,
  ) => {
    if (!financeData.data?.authenticated) {
      throw new Error("Finance data is unavailable");
    }
    const current = financeData.data.profile;
    const profile = await consumerFinanceProfileApi.updateSettings(botId, {
      defaultCurrency: current.defaultCurrency,
      timezone: current.timezone,
      locale: current.localeOverride,
      displayName: current.displayNameOverride,
      ...changes,
    });
    await queryClient.cancelQueries({ queryKey: groshlyReadKey });
    const liveFinance =
      queryClient.getQueryData<ConsumerFinanceStartup>(groshlyReadKey);
    if (!liveFinance?.authenticated)
      throw new Error("Finance data is unavailable");
    const nextFinance = { ...liveFinance, profile };
    queryClient.setQueryData(groshlyReadKey, nextFinance);
    return groshlySnapshot({
      ...nextFinance,
      transactions: queryClient.getQueryData<ConsumerFinanceHistoryPage>(
        historyKey,
      ) ?? { items: [], nextCursor: null },
      transfers:
        queryClient.getQueryData<ConsumerFinanceTransferPage>(
          transferHistoryKey,
        ),
      obligations:
        queryClient.getQueryData<NonNullable<typeof obligations.data>>(
          obligationsKey,
        ) ?? obligations.data,
    });
  };

  return {
    saveRegularPayment,
    changeRegularPayment,
    saveDebt,
    deleteDebt,
    settleDebt,
    saveSettings,
  };
}
