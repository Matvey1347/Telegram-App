"use client";

import type {
  LeadHistoryCommandKind,
  LeadHistoryCommandReceipt,
} from "@telegram-system/shared";
import { Button, ErrorState } from "@/components/ui/primitives";
import type { useLeadHistoryCommands } from "./use-lead-history-commands";

const kindLabel = (kind: LeadHistoryCommandKind, ru: boolean) =>
  ({
    START: ru ? "Запуск" : "Start",
    PAUSE: ru ? "Пауза" : "Pause",
    RESUME: ru ? "Возобновление" : "Resume",
  })[kind];

function Receipt({
  receipt,
  ru,
}: {
  receipt: LeadHistoryCommandReceipt;
  ru: boolean;
}) {
  return (
    <li className="space-y-1 border-b border-neutral-800 py-2 last:border-0">
      <div className="flex flex-wrap justify-between gap-1">
        <span className="font-medium text-neutral-200">
          {kindLabel(receipt.kind, ru)}
        </span>
        <time
          className="text-xs text-neutral-400"
          dateTime={receipt.acceptedAt}
        >
          {new Date(receipt.acceptedAt).toLocaleString(ru ? "ru-RU" : "en-US")}
        </time>
      </div>
      <p className="text-xs text-neutral-400">
        {ru
          ? "Принято; результат выполнения не подтверждён этой квитанцией."
          : "Accepted; this receipt does not confirm execution."}
      </p>
      <details className="break-all text-xs text-neutral-400">
        <summary className="cursor-pointer">
          {ru ? "Детали квитанции" : "Receipt details"}
        </summary>
        <p>
          {ru ? "Команда" : "Command"}: <code>{receipt.clientCommandId}</code>
        </p>
        <p>
          {ru ? "Поколение" : "Generation"}:{" "}
          <code>{receipt.generationId ?? "—"}</code>
        </p>
        <p>
          {ru ? "Состояние при приёме" : "State at acceptance"}:{" "}
          {receipt.collection?.status ?? "—"}
        </p>
        <p>
          {ru ? "Получено при приёме" : "Received at acceptance"}:{" "}
          {receipt.collection?.received ?? "—"}
        </p>
        <p>
          {ru ? "Анализ при приёме" : "Analysis at acceptance"}:{" "}
          {receipt.analysisEnabled
            ? ru
              ? "включён"
              : "enabled"
            : ru
              ? "выключен"
              : "disabled"}
        </p>
      </details>
    </li>
  );
}

export function LeadHistoryReceipts({
  commands,
  ru,
  canRetry,
  canDismiss,
  onDismiss,
}: {
  commands: ReturnType<typeof useLeadHistoryCommands>;
  ru: boolean;
  canRetry: boolean;
  canDismiss: boolean;
  onDismiss: () => void;
}) {
  const {
    history,
    pending,
    receiptMissing,
    verification,
    busy,
    localError,
    storageError,
    lastReceipt,
  } = commands;
  const listed = history.data ?? [];
  const accepted =
    lastReceipt && !listed.some(({ id }) => id === lastReceipt.id)
      ? lastReceipt
      : null;
  return (
    <section
      aria-label={ru ? "Квитанции команд" : "Command receipts"}
      className="space-y-2 border-t border-neutral-800 pt-3"
    >
      {storageError || localError ? (
        <p role="alert" className="text-amber-200">
          {ru
            ? "Не удалось безопасно сохранить или подтвердить команду. Новый запрос не будет отправлен автоматически."
            : "The command could not be safely stored or confirmed. A new request will not be sent automatically."}
        </p>
      ) : null}
      {pending ? (
        <div
          className="space-y-2 rounded-lg bg-neutral-900 p-3"
          aria-live="polite"
        >
          <p className="font-medium">
            {ru
              ? "Команда ожидает подтверждения"
              : "Command awaiting confirmation"}
            : {kindLabel(pending.kind, ru)}
          </p>
          <p className="break-all text-xs text-neutral-400">
            {ru ? "Идентификатор" : "Command ID"}:{" "}
            <code>{pending.clientCommandId}</code>
          </p>
          {busy ? (
            <p role="status">
              {ru ? "Проверяем квитанцию…" : "Checking receipt…"}
            </p>
          ) : receiptMissing ? (
            <p className="text-amber-200">
              {ru
                ? "Квитанция пока не найдена. Повтор возможен только с тем же идентификатором команды."
                : "No receipt was found yet. Only the same command ID may be retried."}
            </p>
          ) : (
            <p className="text-amber-200">
              {ru
                ? "Результат неизвестен. Проверьте квитанцию, прежде чем повторять команду."
                : "The outcome is unknown. Check the receipt before retrying the command."}
            </p>
          )}
          {canDismiss ? (
            <p className="text-amber-200">
              {ru
                ? "Поколение сбора изменилось. Можно явно снять устаревшую команду после повторной проверки. Это не запустит новый сбор."
                : "The collection generation changed. You may explicitly dismiss the obsolete command after verification. This does not start a new collection."}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void verification.refetch()}
            >
              {ru ? "Проверить квитанцию" : "Check receipt"}
            </Button>
            {canDismiss ? (
              <Button
                variant="secondary"
                disabled={busy || storageError}
                onClick={onDismiss}
              >
                {ru ? "Снять устаревшую команду" : "Dismiss obsolete command"}
              </Button>
            ) : null}
            {receiptMissing ? (
              <Button
                disabled={busy || !canRetry || storageError}
                onClick={commands.retry}
              >
                {ru ? "Повторить ту же команду" : "Retry same command"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">
          {ru ? "История команд (последние 20)" : "Command history (last 20)"}
        </h3>
        <Button
          variant="secondary"
          disabled={history.isFetching}
          onClick={() => void history.refetch()}
        >
          {ru ? "Обновить квитанции" : "Refresh receipts"}
        </Button>
      </div>
      {history.isLoading ? (
        <p role="status">{ru ? "Загружаем квитанции…" : "Loading receipts…"}</p>
      ) : null}
      {history.isError ? (
        <ErrorState
          text={
            ru ? "Не удалось загрузить квитанции." : "Could not load receipts."
          }
          onRetry={() => void history.refetch()}
          retryLabel={ru ? "Повторить" : "Retry"}
        />
      ) : null}
      {!history.isError && listed.length ? (
        <ul>
          {listed.map((receipt) => (
            <Receipt key={receipt.id} receipt={receipt} ru={ru} />
          ))}
        </ul>
      ) : null}
      {history.isSuccess && !listed.length ? (
        <p className="text-neutral-400">
          {ru ? "Принятых команд пока нет." : "No accepted commands yet."}
        </p>
      ) : null}
      {accepted ? (
        <div>
          <h4 className="font-medium">
            {ru ? "Подтверждённая квитанция" : "Confirmed receipt"}
          </h4>
          <ul>
            <Receipt receipt={accepted} ru={ru} />
          </ul>
        </div>
      ) : null}
    </section>
  );
}
