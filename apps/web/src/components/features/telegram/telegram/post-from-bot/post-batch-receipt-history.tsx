"use client";

import { useState } from "react";
import { History } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramPostBatchDispatchReceipt } from "@telegram-system/shared";
import {
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/ui/primitives";
import { telegramPostBatchesApi } from "@/lib/features/telegram/telegram-post-batches-api";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { telegramPostBatchKeys } from "@/lib/query-keys";
import { useI18n } from "@/providers/i18n-provider";

export function PostBatchReceiptHistory({
  scope,
  commandId,
  onOpen,
}: {
  scope: ApiRequestScope;
  commandId?: string;
  onOpen: (receipt: TelegramPostBatchDispatchReceipt) => void;
}) {
  const { locale, t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const history = useQuery({
    queryKey: telegramPostBatchKeys.dispatchHistory(scope),
    queryFn: ({ signal }) =>
      telegramPostBatchesApi.dispatchHistory(scope, signal),
    enabled: expanded,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 0,
  });
  const receipts = history.data ?? [];
  const visibleReceipts = commandId
    ? receipts.filter((receipt) => receipt.clientCommandId === commandId)
    : receipts;
  return (
    <section className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-950/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <History size={16} aria-hidden="true" />{" "}
          {t(
            commandId
              ? "telegram.posts.batch.checkAdmission"
              : "telegram.posts.batch.receiptHistory",
          )}
        </Button>
        {expanded ? (
          <Button
            type="button"
            variant="secondary"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            {t("common.refresh")}
          </Button>
        ) : null}
      </div>
      {expanded ? (
        <>
          {history.isFetching && !history.data ? <LoadingState /> : null}
          {history.isError ? (
            <ErrorState
              text={t("telegram.posts.batch.receiptHistoryError")}
              onRetry={() => void history.refetch()}
            />
          ) : null}
          {history.isSuccess && !visibleReceipts.length ? (
            <EmptyState
              text={t(
                commandId
                  ? "telegram.posts.batch.receiptNotFound"
                  : "telegram.posts.batch.noReceipts",
              )}
            />
          ) : null}
          {visibleReceipts.map((receipt) => (
            <article
              key={receipt.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-800 p-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-neutral-100">
                  {t("telegram.posts.batch.receiptAccepted", {
                    count: receipt.queuedDeliveries,
                  })}
                </p>
                <time
                  dateTime={receipt.acceptedAt}
                  className="text-xs text-neutral-400"
                >
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(receipt.acceptedAt))}
                </time>
                <p className="break-all text-xs text-neutral-500">
                  {receipt.batchId}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => onOpen(receipt)}
              >
                {t("telegram.posts.batch.openAcceptedBatch")}
              </Button>
            </article>
          ))}
        </>
      ) : null}
    </section>
  );
}
