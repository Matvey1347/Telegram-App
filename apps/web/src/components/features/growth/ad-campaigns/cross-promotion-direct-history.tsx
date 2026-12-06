"use client";

import { useState } from "react";
import { History } from "lucide-react";
import type {
  CrossPromotionDirectOperation,
  CrossPromotionDirectOperationSummary,
} from "@telegram-system/shared";
import {
  Button,
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { useI18n } from "@/providers/i18n-provider";
import { useCrossPromotionDirectHistory } from "./use-cross-promotion-direct-history";
import {
  samePromotionScope,
  useCrossPromotionDirectScope,
} from "./use-cross-promotion-direct-scope";

export type DirectPromotionHistorySelection = {
  scope: ApiRequestScope;
  operationId: string;
};

const operationStatus = {
  PROCESSING: "ads.direct_schedule.processing",
  SCHEDULED: "ads.direct_schedule.scheduled",
  VERIFY: "ads.direct_schedule.verify",
  FAILED: "ads.direct_schedule.failed",
  REMOVED: "ads.direct_schedule.removed",
} as const satisfies Record<
  CrossPromotionDirectOperationSummary["status"],
  string
>;

const stageStatus = {
  DRAFT: "ads.direct_schedule.preparing_slot",
  SCHEDULE: "ads.direct_schedule.booking_slot",
  SCHEDULED: "ads.direct_schedule.scheduled",
  VERIFY: "ads.direct_schedule.verify",
  FAILED: "ads.direct_schedule.failed",
} as const satisfies Record<
  CrossPromotionDirectOperation["stages"][number]["phase"],
  string
>;

export function CrossPromotionDirectHistoryControl({
  selection,
  onClose,
}: {
  selection: DirectPromotionHistorySelection | null;
  onClose: () => void;
}) {
  const scope = useCrossPromotionDirectScope();
  const workspace = useAppShellWorkspace();
  if (!scope) return null;
  const timezone =
    workspace?.availableWorkspaces.find(({ id }) => id === scope.workspaceId)
      ?.timezone ?? "Europe/Warsaw";
  return (
    <CrossPromotionDirectHistory
      key={`${scope.workspaceId}:${scope.actorId}`}
      scope={scope}
      timezone={timezone}
      initialId={
        selection && samePromotionScope(scope, selection.scope)
          ? selection.operationId
          : null
      }
      onClose={onClose}
    />
  );
}

function CrossPromotionDirectHistory({
  scope,
  timezone,
  initialId,
  onClose,
}: {
  scope: ApiRequestScope;
  timezone: string;
  initialId: string | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [manualOpen, setManualOpen] = useState(false);
  const [selected, setSelected] = useState<{
    initialId: string | null;
    id: string;
  } | null>(null);
  const open = manualOpen || Boolean(initialId);
  const { history, detail, operationId, check, checking, checkError } =
    useCrossPromotionDirectHistory(
      open,
      scope,
      selected?.initialId === initialId ? selected.id : initialId,
    );
  const records = history.data ?? [];
  const operation = detail.data;
  const close = () => {
    setManualOpen(false);
    setSelected(null);
    onClose();
  };
  const title = t("ads.direct_schedule.history");

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        onClick={() => setManualOpen(true)}
      >
        <History size={16} aria-hidden="true" /> {title}
      </Button>
      <Modal open={open} onClose={close} title={title}>
        <div className="space-y-4">
          {history.isError ? (
            <ErrorState
              text={t("ads.direct_schedule.history_error")}
              onRetry={() => void history.refetch()}
            />
          ) : null}
          {records.length ? (
            <FormField label={t("ads.direct_schedule.select")}>
              <Select
                aria-label={t("ads.direct_schedule.select")}
                value={operationId}
                onChange={(event) =>
                  setSelected({ initialId, id: event.target.value })
                }
              >
                {!records.some(({ id }) => id === operationId) &&
                operationId ? (
                  <option value={operationId}>
                    {operation?.title ?? t("ads.direct_schedule.current")}
                  </option>
                ) : null}
                {records.map((record) => (
                  <option key={record.id} value={record.id}>
                    {`${record.title ?? t("ads.direct_schedule.untitled")} · ${t(operationStatus[record.id === operation?.id ? operation.status : record.status])} · ${formatDateTime(record.createdAt, locale, timezone)}`}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : history.isSuccess && !operationId ? (
            <EmptyState text={t("ads.direct_schedule.empty")} />
          ) : null}
          {history.isFetching && !records.length && !operationId ? (
            <LoadingState />
          ) : null}
          {detail.isFetching && !operation ? <LoadingState /> : null}
          {detail.isError ? (
            <ErrorState
              text={t("ads.direct_schedule.detail_error")}
              onRetry={() => void detail.refetch()}
            />
          ) : null}
          {operation ? (
            <section
              aria-label={t("ads.direct_schedule.slots")}
              className="space-y-3"
            >
              <div>
                <h3 className="break-words text-base font-semibold text-neutral-100">
                  {operation.title ?? t("ads.direct_schedule.untitled")}
                </h3>
                <p role="status" className="mt-1 text-sm text-neutral-300">
                  {t(operationStatus[operation.status])} ·{" "}
                  {t("ads.direct_schedule.scheduled_count", {
                    scheduled: operation.scheduled,
                    total: operation.total,
                  })}
                </p>
              </div>
              {operation.status === "PROCESSING" ? (
                <p className="text-sm text-neutral-400">
                  {t("ads.direct_schedule.background")}
                </p>
              ) : null}
              {operation.status === "VERIFY" ? (
                <p className="text-sm text-amber-300">
                  {t("ads.direct_schedule.verify_info")}
                </p>
              ) : null}
              {operation.stages.length ? (
                <ul className="divide-y divide-neutral-800 rounded-lg border border-neutral-800">
                  {operation.stages.map((slot) => (
                    <li
                      key={JSON.stringify([
                        slot.publicationId,
                        slot.telegramChannelId,
                      ])}
                      className="grid gap-1 px-3 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3"
                    >
                      <div className="min-w-0">
                        <div className="break-words text-neutral-100">
                          {slot.channelTitle ?? slot.telegramChannelId}
                        </div>
                        <time
                          dateTime={slot.bookedAt}
                          className="text-xs tabular-nums text-neutral-400"
                        >
                          {formatDateTime(slot.bookedAt, locale, timezone)}
                        </time>
                        {slot.publishedAt ? (
                          <div className="text-xs tabular-nums text-neutral-400">
                            {t("ads.direct_schedule.published")}{" "}
                            <time dateTime={slot.publishedAt}>
                              {formatDateTime(
                                slot.publishedAt,
                                locale,
                                timezone,
                              )}
                            </time>
                          </div>
                        ) : null}
                      </div>
                      <span className="text-neutral-300">
                        {t(stageStatus[slot.phase])}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {checkError ? (
                <p role="alert" className="text-sm text-rose-300">
                  {t("ads.direct_schedule.check_error")}
                </p>
              ) : null}
              {operation.status === "VERIFY" ||
              operation.status === "PROCESSING" ? (
                <div className="flex flex-wrap justify-end gap-2">
                  {operation.status === "PROCESSING" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={detail.isFetching}
                      onClick={() => void detail.refetch()}
                    >
                      {t("common.refresh")}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={checking || detail.isFetching}
                      onClick={check}
                    >
                      {t(
                        checking
                          ? "ads.direct_schedule.checking"
                          : "ads.direct_schedule.check",
                      )}
                    </Button>
                  )}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
