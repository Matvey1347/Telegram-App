"use client";

import { useQueryClient } from "@tanstack/react-query";
import type { LeadHistoryCommandKind } from "@telegram-system/shared";
import { Button, ErrorState } from "@/components/ui/primitives";
import { leadKeys } from "@/lib/features/growth/lead-discovery-query";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { isCurrentApiRequestScope } from "@/hooks/use-active-api-request-scope";
import {
  authoritativeHistoryGeneration,
  useLeadHistoryCommands,
} from "./use-lead-history-commands";
import { LeadHistoryReceipts } from "./lead-history-receipts";
import { useLeadHistoryProgress } from "./use-lead-history-progress";

const ruLabels = {
  RUNNING: "Собираем историю",
  PAUSING: "Останавливаем после текущей страницы",
  PAUSED: "Сбор на паузе",
  COMPLETED: "Сбор завершён",
  FAILED: "Сбор остановлен из-за ошибки",
} as const;
const enLabels = {
  RUNNING: "Collecting history",
  PAUSING: "Stopping after the current page",
  PAUSED: "Collection paused",
  COMPLETED: "Collection complete",
  FAILED: "Collection stopped due to an error",
} as const;

/** Open only on request; no background polling or per-source reads on page load. */
export function LeadHistoryPanel({
  scope,
  sourceId,
  enabled,
  canManage,
  canStartOrResume,
}: {
  scope: ApiRequestScope;
  sourceId: string;
  enabled: boolean;
  canManage: boolean;
  canStartOrResume: boolean;
}) {
  const client = useQueryClient();
  const { workspaceId: workspace } = scope;
  const ru = useOptionalI18n()?.locale !== "en";
  const labels = ru ? ruLabels : enLabels;
  const commands = useLeadHistoryCommands(scope, sourceId);
  const { query, visible, resetPoll } = useLeadHistoryProgress(
    scope,
    sourceId,
    commands.busy || Boolean(commands.pending),
  );
  const progress = query.data;
  const job = progress?.collection;
  const counts = progress?.analysis;
  const active = Boolean(
    progress?.admittedAiOperations ||
    (counts && (counts.waiting || counts.running || counts.other)) ||
    progress?.reconciliationPending,
  );
  const attention = Boolean(
    counts &&
    (counts.needsMetadata ||
      counts.needsMediaAnalysis ||
      counts.failed ||
      counts.unknown),
  );
  const complete = job?.status === "COMPLETED" && !active && !attention;
  const controls = progress?.controls;
  const generation = authoritativeHistoryGeneration(
    query.isSuccess ? progress : undefined,
  );
  const actionPending = commands.busy;
  const canAct =
    enabled &&
    canManage &&
    visible &&
    query.isSuccess &&
    !actionPending &&
    !query.isFetching &&
    Boolean(controls) &&
    generation !== undefined;
  const canNew = canAct && !commands.pending && !commands.storageError;
  const allowedKind = (kind: LeadHistoryCommandKind) =>
    kind === "PAUSE"
      ? controls?.canPause === true
      : canStartOrResume &&
        (kind === "START"
          ? controls?.canStart === true
          : controls?.canResume === true);
  const start = (kind: LeadHistoryCommandKind) => {
    if (canNew && generation !== undefined && allowedKind(kind)) {
      resetPoll();
      commands.start(kind, generation);
    }
  };
  const canRetry =
    canAct &&
    Boolean(
      commands.pending &&
      allowedKind(commands.pending.kind) &&
      commands.pending.expectedGenerationId === generation,
    );
  const canDismiss =
    !query.isFetching &&
    generation !== undefined &&
    Boolean(
      commands.pending &&
      commands.receiptMissing &&
      generation !== commands.pending.expectedGenerationId,
    );
  const refresh = async () => {
    resetPoll();
    if (!isCurrentApiRequestScope(scope)) return;
    const result = await query.refetch();
    if (result.isSuccess && isCurrentApiRequestScope(scope))
      await Promise.all([
        client.invalidateQueries({
          queryKey: leadKeys.sourcesRoot(workspace),
          refetchType: "active",
        }),
        client.invalidateQueries({
          queryKey: leadKeys.feedRoot(workspace),
          refetchType: "active",
        }),
        client.invalidateQueries({
          queryKey: leadKeys.candidatesRoot(workspace),
          refetchType: "active",
        }),
      ]);
  };
  return (
    <div
      className="mt-3 space-y-3 text-sm"
      aria-label={ru ? "Сбор истории канала" : "Channel history collection"}
    >
      <p className="text-neutral-300">
        {ru
          ? "Запуск собирает историю за 90 дней и автоматически анализирует доступные публикации. AI-анализ может расходовать бюджет в рамках разрешений и установленных лимитов."
          : "Starting collects 90 days of history and automatically analyzes available posts. AI analysis can use budget within permissions and configured limits."}
      </p>
      {query.isLoading ? (
        <p role="status">{ru ? "Загружаем состояние…" : "Loading progress…"}</p>
      ) : null}
      {query.isError ? (
        <ErrorState
          text={
            ru
              ? "Не удалось загрузить состояние сбора."
              : "Could not load collection progress."
          }
          onRetry={() => void refresh()}
          retryLabel={ru ? "Повторить" : "Retry"}
        />
      ) : null}
      {query.isSuccess ? (
        <>
          <p role="status" className="text-neutral-200">
            {job?.lastErrorCode === "ACCOUNT_NOT_CONNECTED"
              ? ru
                ? "Ожидаем подключения Telegram"
                : "Waiting for Telegram connection"
              : job
                ? labels[job.status]
                : ru
                  ? "Сбор ещё не запускался"
                  : "Collection has not started"}
          </p>
          {job ? (
            <p className="text-neutral-400">
              {ru
                ? `Получено из Telegram: ${job.received} · Страниц: ${job.pages}`
                : `Received from Telegram: ${job.received} · Pages: ${job.pages}`}
            </p>
          ) : null}
          {job && counts ? (
            <>
              <p className="text-neutral-200">
                {ru
                  ? `Анализ: ожидают ${counts.waiting} · выполняются ${counts.running} · завершены ${counts.completed}`
                  : `Analysis: waiting ${counts.waiting} · running ${counts.running} · completed ${counts.completed}`}
              </p>
              <p className="text-neutral-400">
                {ru ? "Допущенные AI-операции" : "Admitted AI operations"}:{" "}
                {progress.admittedAiOperations}
              </p>
              <p className="text-neutral-400">
                {ru
                  ? `Нужны метаданные: ${counts.needsMetadata} · нужен анализ медиа: ${counts.needsMediaAnalysis} · ошибки: ${counts.failed} · неизвестный результат: ${counts.unknown}`
                  : `Needs metadata: ${counts.needsMetadata} · needs media analysis: ${counts.needsMediaAnalysis} · failed: ${counts.failed} · unknown result: ${counts.unknown}`}
                {counts.other
                  ? ru
                    ? ` · другие состояния: ${counts.other}`
                    : ` · other states: ${counts.other}`
                  : ""}
              </p>
              <p role="status" className="text-neutral-200">
                {!progress.analysisEnabled
                  ? ru
                    ? "Анализ на паузе"
                    : "Analysis paused"
                  : complete
                    ? ru
                      ? "Анализ завершён, кандидаты готовы"
                      : "Analysis complete, candidates ready"
                    : attention && !active && job.status === "COMPLETED"
                      ? ru
                        ? "Есть публикации, требующие внимания"
                        : "Some posts need attention"
                      : ru
                        ? "Анализ продолжается"
                        : "Analysis in progress"}
              </p>
              {!progress.analysisEnabled ? (
                <p className="text-neutral-400">
                  {ru
                    ? "Уже допущенный AI-запрос может быть отправлен или завершиться и быть тарифицирован."
                    : "An already admitted AI request may still be sent or complete and be billed."}
                </p>
              ) : null}
            </>
          ) : null}
          {job ? (
            <p className="text-neutral-400">
              {job.coverage === "GAPPED"
                ? ru
                  ? "В истории есть пропуски."
                  : "There are gaps in history."
                : ru
                  ? "Полнота истории ещё не подтверждена."
                  : "History completeness is not yet confirmed."}
            </p>
          ) : null}
          {job?.status === "FAILED" ? (
            <p className="text-amber-200">
              {ru
                ? "Проверьте доступ к каналу и подключение Telegram, затем продолжите сбор."
                : "Check channel access and the Telegram connection, then resume collection."}
            </p>
          ) : null}
          {job?.lastErrorCode === "ACCOUNT_NOT_CONNECTED" ? (
            <p className="text-amber-200">
              {ru
                ? "Подключите Telegram-аккаунт: сбор продолжится после восстановления соединения."
                : "Connect the Telegram account: collection will continue once the connection is restored."}
            </p>
          ) : null}
          {job?.lastErrorCode &&
          job.lastErrorCode !== "ACCOUNT_NOT_CONNECTED" &&
          job.status !== "FAILED" ? (
            <p className="text-amber-200">
              {job.lastErrorCode === "LEAD_DAILY_POST_QUOTA"
                ? ru
                  ? "Достигнут суточный лимит публикаций. Продолжите сбор позднее."
                  : "The daily post limit was reached. Resume collection later."
                : ru
                  ? "Сбор остановлен из-за ограничения или ошибки. Проверьте доступ к источнику и повторите."
                  : "Collection stopped due to a limit or error. Check source access and retry."}
            </p>
          ) : null}
          {canManage && (!enabled || !canStartOrResume) ? (
            <p className="text-neutral-400">
              {ru
                ? "Для запуска и продолжения нужны включённый поиск, разрешения на анализ, активный источник и подключённый Telegram-аккаунт."
                : "Starting or resuming requires enabled search, analysis permission, an active source and a connected Telegram account."}
            </p>
          ) : null}
          {canManage && (!controls || generation === undefined) ? (
            <p role="status" className="text-amber-200">
              {ru
                ? "Управление недоступно: сервер не подтвердил допустимые команды или поколение."
                : "Controls are unavailable: the server did not confirm allowed commands or the generation."}
            </p>
          ) : null}
          {controls?.restartRequired ? (
            <p className="text-amber-200">
              {ru
                ? "Предыдущий сбор нельзя безопасно продолжить. Для нового сбора требуется явный запуск."
                : "The previous collection cannot safely resume. A new collection requires an explicit start."}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {canManage && controls?.canStart ? (
              <Button
                disabled={!canNew || !allowedKind("START")}
                onClick={() => start("START")}
              >
                {job
                  ? ru
                    ? "Повторить сбор"
                    : "Collect again"
                  : ru
                    ? "Проанализировать 90 дней"
                    : "Analyze 90 days"}
              </Button>
            ) : null}
            {canManage && controls?.canPause ? (
              <Button
                variant="secondary"
                disabled={!canNew || !allowedKind("PAUSE")}
                onClick={() => start("PAUSE")}
              >
                {ru ? "Пауза" : "Pause"}
              </Button>
            ) : null}
            {canManage && controls?.canResume ? (
              <Button
                variant="secondary"
                disabled={!canNew || !allowedKind("RESUME")}
                onClick={() => start("RESUME")}
              >
                {ru ? "Продолжить обработку" : "Resume processing"}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              disabled={query.isFetching || actionPending}
              onClick={() => void refresh()}
            >
              {ru ? "Обновить состояние" : "Refresh progress"}
            </Button>
          </div>
        </>
      ) : null}
      <LeadHistoryReceipts
        commands={commands}
        ru={ru}
        canRetry={canRetry}
        canDismiss={canDismiss}
        onDismiss={() => void commands.dismissObsolete()}
      />
    </div>
  );
}
