"use client";

import Link from "next/link";
import { History } from "lucide-react";
import type {
  TelegramAdSaleCheckoutOperation,
  TelegramAdSaleCheckoutOperationStageStatus,
} from "@telegram-system/shared";
import { Button, FormField, Modal, Select } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import type { ApiRequestScope } from "@/lib/http/api-client";
import { useI18n } from "@/providers/i18n-provider";
import { useAdSaleCheckoutStatus } from "./use-ad-sale-checkout-status";

const operationLabels = {
  PENDING: "adSales.checkout.pending",
  RUNNING: "adSales.checkout.running",
  SCHEDULED: "adSales.checkout.scheduled",
  PARTIAL: "adSales.checkout.partial",
  FAILED: "adSales.checkout.failed",
  CHECK_REQUIRED: "adSales.checkout.checkRequired",
} as const satisfies Record<TelegramAdSaleCheckoutOperation["status"], string>;

const stageLabels = {
  PENDING_DRAFT: "adSales.checkout.preparingDraft",
  PENDING_SCHEDULE: "adSales.checkout.preparingSchedule",
  SCHEDULED: "adSales.placementStatus.scheduled",
  CHECK_REQUIRED: "adSales.checkout.checkRequired",
  FAILED: "adSales.checkout.stageFailed",
} as const satisfies Record<TelegramAdSaleCheckoutOperationStageStatus, string>;

export function AdSaleCheckoutStatusDialog({
  open,
  scope,
  initialOperationId,
  channels,
  workspaceTimezone,
  onClose,
  onSettled,
}: {
  open: boolean;
  scope: ApiRequestScope;
  initialOperationId?: string;
  channels: readonly { id: string; title: string }[];
  workspaceTimezone: string;
  onClose: () => void;
  onSettled: (operation: TelegramAdSaleCheckoutOperation) => void;
}) {
  const { locale, t } = useI18n();
  const job = useAdSaleCheckoutStatus(
    scope,
    open,
    initialOperationId,
    onSettled,
  );
  const { operation } = job;
  const channelTitles = new Map(channels.map(({ id, title }) => [id, title]));
  const formatInstant = (value: string) =>
    formatDateTime(value, locale, workspaceTimezone);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("adSales.checkout.history")}
      titleIcon={<History size={18} aria-hidden="true" />}
      headerAction={
        <Button
          type="button"
          variant="secondary"
          disabled={job.checking}
          onClick={job.refresh}
        >
          {t("adSales.checkout.refresh")}
        </Button>
      }
    >
      <div className="space-y-4">
        {job.operations.length > 1 ? (
          <FormField label={t("adSales.checkout.previous")}>
            <Select
              aria-label={t("adSales.checkout.previous")}
              value={operation?.id ?? ""}
              onChange={(event) => job.select(event.target.value)}
            >
              {job.operations.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {formatInstant(entry.createdAt)} ·{" "}
                  {t(operationLabels[entry.status])}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        {job.readError ? (
          <p role="alert" className="text-sm text-rose-300">
            {t("adSales.checkout.readError")}
          </p>
        ) : null}
        {job.loading ? (
          <p role="status" className="text-sm text-neutral-300">
            {t("adSales.checkout.loading")}
          </p>
        ) : null}
        {!operation && !job.loading && !job.readError ? (
          <p className="text-sm text-neutral-300">
            {t("adSales.checkout.empty")}
          </p>
        ) : null}
        {operation ? (
          <>
            <section className="rounded-xl border border-neutral-800 bg-neutral-950/60 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-neutral-100">
                    {t("adSales.checkout.accepted")}
                  </h4>
                  <p className="mt-1 text-sm text-neutral-300">
                    {t(
                      operation.financeSkipped
                        ? "adSales.checkout.withoutPayment"
                        : "adSales.checkout.paymentRecorded",
                    )}
                  </p>
                  <p className="mt-1 text-xs text-neutral-400">
                    {formatInstant(operation.createdAt)}
                  </p>
                </div>
                <Link
                  href={`/ad-sales/sales?saleId=${encodeURIComponent(operation.saleId)}`}
                  className="inline-flex min-h-10 items-center rounded-lg border border-neutral-700 px-3 text-sm text-blue-300 hover:bg-neutral-800"
                  onClick={onClose}
                >
                  {t("adSales.checkout.openSale")}
                </Link>
              </div>
              <p role="status" className="mt-3 text-sm text-neutral-200">
                {t(operationLabels[operation.status])} ·{" "}
                {t("adSales.checkout.progress", {
                  complete: operation.completed,
                  total: operation.total,
                })}
              </p>
            </section>
            <ul
              aria-label={t("adSales.checkout.placements")}
              className="divide-y divide-neutral-800"
            >
              {operation.stages.map((stage) => (
                <li
                  key={stage.placementId}
                  className="flex flex-wrap items-start justify-between gap-2 py-3"
                >
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-neutral-100">
                      {channelTitles.get(stage.channelId) ??
                        t("adSales.checkout.channel")}
                    </p>
                    <p className="mt-1 text-xs text-neutral-400">
                      {formatInstant(stage.publishedAt ?? stage.scheduledAt)}
                    </p>
                  </div>
                  <span
                    className={`text-sm ${
                      stage.status === "FAILED"
                        ? "text-rose-300"
                        : stage.status === "CHECK_REQUIRED"
                          ? "text-amber-300"
                          : "text-neutral-200"
                    }`}
                  >
                    {stage.publishedAt
                      ? t("adSales.placementStatus.published")
                      : t(stageLabels[stage.status])}
                  </span>
                </li>
              ))}
            </ul>
            {operation.stages.some(
              ({ status }) => status === "CHECK_REQUIRED",
            ) ? (
              <div className="space-y-2">
                <p className="text-sm text-amber-200">
                  {t("adSales.checkout.checkHint")}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={job.verifying}
                  onClick={() => void job.verify()}
                >
                  {t(
                    job.verifying
                      ? "adSales.checkout.verifying"
                      : "adSales.checkout.verify",
                  )}
                </Button>
                {job.verificationError ? (
                  <p role="alert" className="text-sm text-rose-300">
                    {t("adSales.checkout.verificationError")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
