"use client";

import type { QueryClient } from "@tanstack/react-query";
import type { LeadRefreshOperation } from "@telegram-system/shared";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import {
  leadKeys,
  invalidateLeadResults,
} from "@/lib/features/growth/lead-discovery-query";
import {
  assertActiveRequestScope,
  type ApiRequestScope,
} from "@/lib/http/api-client";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";
import { Button } from "@/components/ui/primitives";

type Input = { sourceId: string | null };
const operationApi = {
  list: (scope: ApiRequestScope, signal: AbortSignal) =>
    leadDiscoveryApi.listRefresh(scope, signal),
  detail: (scope: ApiRequestScope, operationId: string, signal: AbortSignal) =>
    leadDiscoveryApi.detailRefresh(scope, operationId, signal),
  admit: (scope: ApiRequestScope, input: Input, clientCommandId: string) =>
    leadDiscoveryApi.admitRefresh(scope, { ...input, clientCommandId }),
  cancel: (scope: ApiRequestScope, operationId: string) =>
    leadDiscoveryApi.cancelRefresh(scope, operationId),
  commandKey: (workspaceId: string, actorId: string, input: Input) =>
    JSON.stringify(["lead-refresh", workspaceId, actorId, input.sourceId]),
  hasAppliedItems: (operation: LeadRefreshOperation) =>
    operation.updated > 0 ||
    Boolean(operation.stages?.some((stage) => stage.pages > 0)),
  recoveredCommand: (operation: LeadRefreshOperation) => ({
    input: { sourceId: operation.sourceId },
    clientCommandId: operation.clientCommandId,
  }),
  expiredCode: "LEAD_REFRESH_COMMAND_EXPIRED",
};

export function useLeadRefreshOperations(
  scope: ApiRequestScope | null,
  client: QueryClient,
) {
  return useDurableImportOperation<LeadRefreshOperation, Input>({
    open: Boolean(scope),
    requestScope: scope ?? undefined,
    listKeyFor: leadKeys.refreshOperations,
    operationApi,
    loadSelectedDetail: true,
    onApplied: async () => {
      if (!scope) return;
      assertActiveRequestScope(scope);
      await invalidateLeadResults(client, scope.workspaceId);
    },
  });
}

export function LeadRefreshHistory({
  refresh,
  ru,
}: {
  refresh: ReturnType<typeof useLeadRefreshOperations>;
  ru: boolean;
}) {
  const operation = refresh.operation;
  return (
    <div className="space-y-2">
      {refresh.readError || refresh.actionError ? (
        <p role="alert" className="text-xs text-amber-200">
          {ru
            ? "Не удалось получить подтверждение. Проверьте сохранённые операции."
            : "Confirmation is unavailable. Check saved operations."}
        </p>
      ) : null}
      {refresh.operations.length > 1 ? (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          <span>{ru ? "История обновлений" : "Refresh history"}</span>
          <select
            value={operation?.id ?? ""}
            onChange={(event) => refresh.select(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-900 p-2"
          >
            {refresh.operations.map((item) => (
              <option key={item.id} value={item.id}>
                {new Date(item.acceptedAt).toLocaleString(
                  ru ? "ru-RU" : "en-GB",
                )}{" "}
                · {item.status}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {operation ? (
        <div className="rounded-xl border border-neutral-800 p-3 text-sm">
          <p role="status">
            {ru
              ? `Обновлено: ${operation.updated} · Ошибок: ${operation.failed} · Пропущено: ${operation.skipped}`
              : `Updated: ${operation.updated} · Errors: ${operation.failed} · Skipped: ${operation.skipped}`}{" "}
            {refresh.active
              ? ` · ${operation.updated + operation.failed + operation.skipped + operation.cancelled}/${operation.total}`
              : ""}{" "}
            {operation.cancelled
              ? ` · ${ru ? "Отменено" : "Cancelled"}: ${operation.cancelled}`
              : ""}
          </p>
          {operation.stages?.length ? (
            <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-neutral-400">
              {operation.stages.map((stage) => (
                <li key={stage.sourceId}>
                  {stage.sourceTitle} · {stage.status} ·{" "}
                  {ru ? "Проверено" : "Scanned"}: {stage.received}
                  {stage.truncated ? " (500+)" : ""}
                  {stage.errorCode ? ` · ${stage.errorCode}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={refresh.refresh}
              disabled={refresh.checking}
            >
              {ru ? "Проверить статус" : "Check status"}
            </Button>
            {operation.canCancel ? (
              <Button
                type="button"
                variant="secondary"
                disabled={refresh.busy}
                onClick={() => refresh.cancel(operation.id)}
              >
                {ru ? "Отменить" : "Cancel"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : refresh.readError ? (
        <Button type="button" variant="secondary" onClick={refresh.refresh}>
          {ru ? "Проверить статус" : "Check status"}
        </Button>
      ) : null}
    </div>
  );
}
