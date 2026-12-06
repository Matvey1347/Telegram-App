"use client";

import { useState } from "react";
import { History } from "lucide-react";
import type { MutualPromotionActivationOperation } from "@telegram-system/shared";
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
import { useOptionalI18n } from "@/providers/i18n-provider";
import {
  samePromotionScope,
  useCrossPromotionDirectScope,
} from "../use-cross-promotion-direct-scope";
import type { FolderActivationSelection } from "./use-folder-activation";
import { useFolderActivationHistory } from "./use-folder-activation-history";
import { MutualPromotionFolderStatusBadge } from "./mutual-promotion-folder-status-badge";

export function FolderActivationHistoryControl({
  selection,
  onClose,
}: {
  selection: FolderActivationSelection | null;
  onClose: () => void;
}) {
  const scope = useCrossPromotionDirectScope();
  const workspace = useAppShellWorkspace();
  if (!scope) return null;
  const timezone =
    workspace?.availableWorkspaces.find(({ id }) => id === scope.workspaceId)
      ?.timezone ?? "Europe/Warsaw";
  return (
    <FolderActivationHistory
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

function FolderActivationHistory({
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
  const i18n = useOptionalI18n();
  const title =
    i18n?.t("ads.folder_activation.history") ?? "Folder activation history";
  const [manualOpen, setManualOpen] = useState(false);
  const [selected, setSelected] = useState<{
    initialId: string | null;
    id: string;
  } | null>(null);
  const open = manualOpen || Boolean(initialId);
  const { history, detail, operationId, processing } =
    useFolderActivationHistory(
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
              text={
                i18n?.t("ads.folder_activation.history_error") ??
                "Could not load folder activation history."
              }
              onRetry={() => void history.refetch()}
            />
          ) : null}
          {records.length ? (
            <FormField
              label={
                i18n?.t("ads.folder_activation.select") ?? "Activation receipt"
              }
            >
              <Select
                aria-label={
                  i18n?.t("ads.folder_activation.select") ??
                  "Activation receipt"
                }
                value={operationId}
                onChange={(event) =>
                  setSelected({ initialId, id: event.target.value })
                }
              >
                {operationId &&
                !records.some(({ id }) => id === operationId) ? (
                  <option value={operationId}>
                    {operation?.folderTitle ?? operationId}
                  </option>
                ) : null}
                {records.map((record) => (
                  <option key={record.id} value={record.id}>
                    {record.folderTitle} ·{" "}
                    {formatDateTime(record.acceptedAt, i18n?.locale, timezone)}
                  </option>
                ))}
              </Select>
            </FormField>
          ) : history.isSuccess && !operationId ? (
            <EmptyState
              text={
                i18n?.t("ads.folder_activation.empty") ??
                "No activation receipts yet."
              }
            />
          ) : null}
          {(history.isFetching && !records.length && !operationId) ||
          (detail.isFetching && !operation) ? (
            <LoadingState />
          ) : null}
          {detail.isError ? (
            <ErrorState
              text={
                i18n?.t("ads.folder_activation.detail_error") ??
                "Could not load this activation receipt."
              }
              onRetry={() => void detail.refetch()}
            />
          ) : null}
          {operation ? (
            <>
              <FolderActivationSummary
                operation={operation}
                timezone={timezone}
              />
              <div className="flex flex-wrap justify-end gap-2">
                {processing ? (
                  <p className="mr-auto self-center text-sm text-neutral-400">
                    {i18n?.t("ads.folder_activation.background") ??
                      "Preparation continues in the background."}
                  </p>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={detail.isFetching}
                  onClick={() => void detail.refetch()}
                >
                  {i18n?.t("common.refresh") ?? "Refresh"}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

function FolderActivationSummary({
  operation,
  timezone,
}: {
  operation: MutualPromotionActivationOperation;
  timezone: string;
}) {
  const i18n = useOptionalI18n();
  const counts = [
    [
      i18n?.t("ads.folder_activation.scheduled") ?? "Scheduled",
      operation.scheduled,
    ],
    [
      i18n?.t("ads.folder_activation.published") ?? "Published",
      operation.published,
    ],
    [i18n?.t("ads.folder_activation.pending") ?? "Pending", operation.pending],
    [
      i18n?.t("ads.folder_activation.verify") ?? "Verification required",
      operation.verificationPending,
    ],
    [i18n?.t("ads.folder_activation.failed") ?? "Failed", operation.failed],
    [i18n?.t("ads.folder_activation.deleted") ?? "Deleted", operation.deleted],
    [i18n?.t("ads.folder_activation.skipped") ?? "Skipped", operation.skipped],
  ] as const;
  return (
    <section
      className="space-y-3"
      aria-label={
        i18n?.t("ads.folder_activation.select") ?? "Activation receipt"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-neutral-100">
            {operation.folderTitle}
          </h3>
          <p className="text-xs text-neutral-400">
            {i18n?.t("ads.folder_activation.accepted") ?? "Accepted"}{" "}
            <time dateTime={operation.acceptedAt}>
              {formatDateTime(operation.acceptedAt, i18n?.locale, timezone)}
            </time>
          </p>
        </div>
        {operation.status === "DELETED" ? (
          <span className="text-xs text-neutral-400">
            {i18n?.t("ads.folder_activation.deleted") ?? "Deleted"}
          </span>
        ) : (
          <MutualPromotionFolderStatusBadge status={operation.status} />
        )}
      </div>
      <dl
        className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-neutral-800 p-3 sm:grid-cols-4"
        role="status"
      >
        <div>
          <dt className="text-xs text-neutral-400">
            {i18n?.t("ads.folder_activation.total") ?? "Total deliveries"}
          </dt>
          <dd className="text-base font-semibold tabular-nums text-neutral-100">
            {operation.total}
          </dd>
        </div>
        {counts.map(([label, count]) => (
          <div key={label}>
            <dt className="text-xs text-neutral-400">{label}</dt>
            <dd className="text-base font-semibold tabular-nums text-neutral-100">
              {count}
            </dd>
          </div>
        ))}
      </dl>
      {operation.verificationPending > 0 ? (
        <p role="status" className="text-sm text-amber-300">
          {i18n?.t("ads.folder_activation.verify_info") ??
            "Some Telegram deliveries require verification. They must not be sent again blindly."}
        </p>
      ) : null}
    </section>
  );
}
