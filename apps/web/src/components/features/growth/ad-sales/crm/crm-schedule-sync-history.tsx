"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type {
  CrmInitialSyncTargetPage,
  CrmScheduleSyncTargetPage,
  CrmScheduleSyncMode,
  CrmScheduleSyncOperation,
} from "@telegram-system/shared";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button } from "@/components/ui/primitives";

type Input = { accountIds: string[]; mode: CrmScheduleSyncMode };
const operationApi = {
  list: (scope: ApiRequestScope, signal: AbortSignal) =>
    telegramCrmApi.listScheduleSync(scope, signal),
  detail: (scope: ApiRequestScope, id: string, signal: AbortSignal) =>
    telegramCrmApi.detailScheduleSync(scope, id, signal),
  admit: (scope: ApiRequestScope, input: Input, clientCommandId: string) =>
    telegramCrmApi.admitScheduleSync(scope, { ...input, clientCommandId }),
  cancel: (scope: ApiRequestScope, id: string) =>
    telegramCrmApi.cancelScheduleSync(scope, id),
  commandKey: (workspaceId: string, actorId: string, input: Input) =>
    JSON.stringify([
      "crm-schedule-sync",
      workspaceId,
      actorId,
      [...input.accountIds].sort(),
      ...(input.mode === "FULL" ? ["FULL"] : []),
    ]),
  recoveredCommand: (operation: CrmScheduleSyncOperation) => ({
    input: {
      accountIds: operation.accountIds,
      mode: operation.mode ?? "SCHEDULES",
    },
    clientCommandId: operation.clientCommandId,
  }),
  hasAppliedItems: (operation: CrmScheduleSyncOperation) =>
    operation.updatedDialogs > 0 ||
    operation.accounts.some(
      (account) =>
        account.importedConversations > 0 || account.importedMessages > 0,
    ),
  expiredCode: "CRM_SCHEDULE_SYNC_COMMAND_EXPIRED",
};
export function useCrmScheduleSyncOperations(
  scope: ApiRequestScope | null,
  client: QueryClient,
) {
  return useDurableImportOperation<CrmScheduleSyncOperation, Input>({
    open: Boolean(scope),
    requestScope: scope ?? undefined,
    listKeyFor: telegramCrmKeys.scheduleSyncOperations,
    operationApi,
    loadSelectedDetail: true,
    onApplied: async () => {
      if (!scope) return;
      assertActiveRequestScope(scope);
      await Promise.all(
        [
          telegramCrmKeys.inboxFacets(),
          telegramCrmKeys.inboxConversations(),
          telegramCrmKeys.contactLists(),
          telegramCrmKeys.inboxLists(),
          telegramCrmKeys.unread(),
        ].map((queryKey) => client.invalidateQueries({ queryKey })),
      );
    },
  });
}
export function CrmScheduleSyncHistory({
  job,
  scope,
}: {
  job: ReturnType<typeof useCrmScheduleSyncOperations>;
  scope: ApiRequestScope;
}) {
  const operation = job.operation;
  const i18n = useOptionalI18n();
  return (
    <div className="mt-4 space-y-2">
      {job.readError || job.actionError ? (
        <p role="alert" className="text-sm text-amber-300">
          {i18n?.t("crm.settings.operation_error") ??
            "Не удалось подтвердить операцию. Проверьте сохранённый статус."}
        </p>
      ) : null}
      {job.operations.length > 1 ? (
        <label className="flex items-center gap-2 text-sm">
          <span>
            {i18n?.t("crm.settings.operation_history") ??
              "История синхронизаций CRM"}
          </span>
          <select
            value={operation?.id ?? ""}
            onChange={(event) => job.select(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-900 p-2"
          >
            {job.operations.map((item) => (
              <option key={item.id} value={item.id}>
                {new Date(item.acceptedAt).toLocaleString()} · {item.status}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {operation ? (
        <div className="rounded-xl border border-neutral-800 p-3 text-sm">
          <p role="status">
            {i18n?.t("crm.settings.operation_progress", {
              checked: operation.checked,
              total: operation.total,
              scheduled: operation.scheduledDialogs,
              updated: operation.updatedDialogs,
              failed: operation.failed,
              stale: operation.stale,
              cancelled: operation.cancelled,
            }) ??
              `Проверено ${operation.checked} из ${operation.total} чатов. С очередью ${operation.scheduledDialogs}. Обновлено ${operation.updatedDialogs}. Ошибки ${operation.failed}. Устаревшие ${operation.stale}. Отменено ${operation.cancelled}.`}
          </p>
          <ul className="mt-2 space-y-1 text-xs text-neutral-400">
            {operation.accounts.map((account) => (
              <li key={account.accountId}>
                {account.accountLabel} · {account.status} · {account.checked}/
                {account.total}
                {account.errorCode ? ` · ${account.errorCode}` : ""}
                {operation.mode === "FULL" ? (
                  <p>
                    {i18n?.t("crm.settings.initial_progress", {
                      scanned: account.scannedDialogs,
                      conversations: account.importedConversations,
                      messages: account.importedMessages,
                      failed: account.historyFailures,
                    }) ??
                      `Диалоги: ${account.scannedDialogs}. Импортировано чатов: ${account.importedConversations}, сообщений: ${account.importedMessages}. Ошибки истории: ${account.historyFailures}.`}{" "}
                    {account.initialPhase}
                  </p>
                ) : null}
                {operation.mode === "FULL" ? (
                  <CrmScheduleSyncTargets
                    key={operation.id + account.accountId + "history"}
                    scope={scope}
                    operation={operation}
                    accountId={account.accountId}
                    kind="history"
                  />
                ) : null}
                <CrmScheduleSyncTargets
                  key={operation.id + account.accountId}
                  scope={scope}
                  operation={operation}
                  accountId={account.accountId}
                />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={job.checking}
              onClick={job.refresh}
            >
              {i18n?.t("crm.settings.check_status") ?? "Проверить статус"}
            </Button>
            {operation.canCancel ? (
              <Button
                type="button"
                variant="secondary"
                disabled={job.busy}
                onClick={() => job.cancel(operation.id)}
              >
                {i18n?.t("crm.settings.cancel_operation") ?? "Отменить"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : job.readError || job.actionError ? (
        <Button type="button" variant="secondary" onClick={job.refresh}>
          {i18n?.t("crm.settings.check_status") ?? "Проверить статус"}
        </Button>
      ) : null}
    </div>
  );
}

function CrmScheduleSyncTargets({
  scope,
  operation,
  accountId,
  kind = "schedule",
}: {
  scope: ApiRequestScope;
  operation: CrmScheduleSyncOperation;
  accountId: string;
  kind?: "schedule" | "history";
}) {
  const i18n = useOptionalI18n();
  const [open, setOpen] = useState(false);
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const targets = useQuery<
    CrmInitialSyncTargetPage | CrmScheduleSyncTargetPage
  >({
    queryKey: telegramCrmKeys.scheduleSyncTargets(
      scope.workspaceId,
      scope.actorId,
      operation.id,
      accountId,
      operation.updatedAt,
      cursor,
      kind,
    ),
    queryFn: ({ signal }) =>
      (kind === "history"
        ? telegramCrmApi.initialSyncTargets
        : telegramCrmApi.scheduleSyncTargets)(
        scope,
        operation.id,
        accountId,
        cursor,
        signal,
      ),
    enabled: open,
    staleTime: 60_000,
  });
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mt-1"
    >
      <summary className="cursor-pointer">
        {kind === "history"
          ? (i18n?.t("crm.settings.history_results") ??
            "Результаты импорта истории")
          : (i18n?.t("crm.settings.schedule_results") ?? "Результаты по чатам")}
      </summary>
      {open ? (
        <div className="mt-2 space-y-2">
          {targets.isPending ? (
            <p role="status">
              {i18n?.t("crm.settings.loading_results") ??
                "Загрузка результатов…"}
            </p>
          ) : null}
          {targets.isError ? (
            <p role="alert">
              {i18n?.t("crm.settings.results_error") ??
                "Не удалось загрузить результаты."}{" "}
              <button type="button" onClick={() => targets.refetch()}>
                {i18n?.t("crm.settings.retry_results") ?? "Повторить"}
              </button>
            </p>
          ) : null}
          {targets.data?.items.length === 0 ? (
            <p>
              {i18n?.t("crm.settings.no_results") ?? "Нет чатов для проверки."}
            </p>
          ) : null}
          <ul className="space-y-1">
            {targets.data?.items.map((item) => (
              <li key={item.conversationId} className="break-all">
                {item.conversationId} · {item.status}
                {"importedMessages" in item
                  ? ` · ${i18n?.t("crm.settings.imported_messages", { count: item.importedMessages }) ?? `Импортировано: ${item.importedMessages}`}`
                  : null}
                {"scheduledCount" in item && item.scheduledCount !== null
                  ? ` · ${i18n?.t("crm.settings.scheduled_messages", { count: item.scheduledCount }) ?? `Запланировано: ${item.scheduledCount}`}`
                  : ""}
                {item.errorCode ? ` · ${item.errorCode}` : ""}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            {cursors.length > 1 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCursors((previous) => previous.slice(0, -1))}
              >
                {i18n?.t("crm.settings.previous_results") ?? "Назад"}
              </Button>
            ) : null}
            {targets.data?.nextCursor ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setCursors((previous) => [
                    ...previous,
                    targets.data!.nextCursor,
                  ])
                }
              >
                {i18n?.t("crm.settings.next_results") ?? "Далее"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </details>
  );
}
