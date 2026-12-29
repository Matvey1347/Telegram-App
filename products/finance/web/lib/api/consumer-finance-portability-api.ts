import type {
  ConsumerFinanceImportRun,
  ConsumerFinanceImportRunResponse,
  ConsumerFinancePortabilityHistory,
  ConsumerFinanceRollbackResult,
} from "@telegram-system/shared";
import {
  consumerFinanceHttp,
  consumerFinanceRoot,
  consumerRequest,
  startupRequest,
} from "@consumer-finance/web/lib/api/consumer-finance-http";

export const consumerFinancePortabilityApi = {
  portabilityHistory: async (botId: string) =>
    (
      await consumerFinanceHttp.get<ConsumerFinancePortabilityHistory>(
        `${consumerFinanceRoot(botId)}/portability-history`,
        consumerRequest(),
      )
    ).data,
  rollbackImport: async (botId: string, importId: string) =>
    (
      await consumerFinanceHttp.post<ConsumerFinanceRollbackResult>(
        `${consumerFinanceRoot(botId)}/imports/${encodeURIComponent(importId)}/rollback`,
        { confirmation: "ROLLBACK FINANCE IMPORT" },
        consumerRequest(),
      )
    ).data,
  startImport: async (input: {
    botId: string;
    file: File;
    mode: "ADD" | "REPLACE";
    replacementCommand?: string;
  }): Promise<ConsumerFinanceImportRun> => {
    const form = new FormData();
    form.append("file", input.file, input.file.name);
    form.append("mode", input.mode);
    if (input.replacementCommand) {
      form.append("replacementCommand", input.replacementCommand);
    }
    const { data } =
      await consumerFinanceHttp.post<ConsumerFinanceImportRunResponse>(
        `${consumerFinanceRoot(input.botId)}/import-runs`,
        form,
        consumerRequest(),
      );
    return data.run!;
  },
  currentImport: async (botId: string) =>
    (
      await consumerFinanceHttp.get<ConsumerFinanceImportRunResponse>(
        `${consumerFinanceRoot(botId)}/import-runs/current`,
        startupRequest(),
      )
    ).data.run,
  cancelImport: async (botId: string, runId: string) => {
    await consumerFinanceHttp.post(
      `${consumerFinanceRoot(botId)}/import-runs/${encodeURIComponent(runId)}/cancel`,
      {},
      startupRequest(),
    );
  },
};

export const CONSUMER_FINANCE_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
