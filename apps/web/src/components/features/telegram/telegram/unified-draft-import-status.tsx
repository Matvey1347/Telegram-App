import type { TelegramDraftImportOperationStatus } from "@telegram-system/shared";
import { Button, Select } from "@/components/ui/primitives";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { useI18n } from "@/providers/i18n-provider";
import {
  UnifiedImportProgress,
  type UnifiedImportProgressStatus,
} from "./unified-import-progress";
import type { useUnifiedDraftImport } from "./use-unified-draft-import";

const progressStatus: Record<
  TelegramDraftImportOperationStatus,
  UnifiedImportProgressStatus
> = {
  PENDING: "queued",
  RUNNING: "running",
  SUCCESS: "completed",
  PARTIAL: "completed-with-errors",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

export function UnifiedDraftImportStatus({
  channelId,
  draft,
}: {
  channelId: string;
  draft: ReturnType<typeof useUnifiedDraftImport>;
}) {
  const { t, locale } = useI18n();
  const { operation, operations, loading, readError, actionError, active } =
    draft;
  if (!operation && !loading && !readError && !actionError) return null;

  return (
    <div className="space-y-2">
      {operations.length > 1 ? (
        <Select
          aria-label={t("telegram.posts.import.draftHistory")}
          value={operation?.id ?? ""}
          onChange={(event) => draft.select(event.target.value)}
          disabled={draft.busy}
        >
          {operations.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: "short",
                timeStyle: "short",
              }).format(new Date(entry.createdAt))}
              {` · ${t(`telegram.posts.import.progressStatus.${progressStatus[entry.status]}`)} · ${entry.completed}/${entry.total}`}
            </option>
          ))}
        </Select>
      ) : null}
      {loading && !operation ? (
        <p role="status" className="text-sm text-neutral-400">
          {t("telegram.posts.import.draftHistoryLoading")}
        </p>
      ) : null}
      {readError || actionError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t(
            draft.commandExpired
              ? "telegram.posts.import.draftCommandExpired"
              : readError
                ? "telegram.posts.import.draftReadError"
                : "telegram.posts.import.draftActionError",
          )}
        </p>
      ) : null}
      {operation ? (
        <UnifiedImportProgress
          status={progressStatus[operation.status]}
          draftCounts={{
            completed: operation.completed,
            total: operation.total,
          }}
          entries={operation.items.map((item, index) => ({
            item: {
              kind: "operation",
              section:
                item.status === "GROUP_CREATED" ||
                item.status === "GROUP_UPDATED"
                  ? "groups"
                  : item.status === "HYPOTHESIS_CREATED" ||
                      item.status === "HYPOTHESIS_UPDATED"
                    ? "hypotheses"
                    : "posts",
              action:
                item.status === "DELETED"
                  ? "DELETE"
                  : item.status === "UPDATED" ||
                      item.status === "GROUP_UPDATED" ||
                      item.status === "HYPOTHESIS_UPDATED"
                    ? "UPDATE"
                    : "CREATE",
              ref: item.ref,
              status: item.status !== "FAILED" ? "success" : "failed",
              message:
                item.status !== "FAILED"
                  ? t(
                      item.status === "DELETED"
                        ? "telegram.posts.import.draftDeleted"
                        : item.status === "GROUP_CREATED" ||
                            item.status === "GROUP_UPDATED"
                          ? "telegram.posts.import.draftGroupCreated"
                          : item.status === "HYPOTHESIS_CREATED" ||
                              item.status === "HYPOTHESIS_UPDATED"
                            ? "telegram.posts.import.draftHypothesisCreated"
                            : "telegram.posts.import.draftCreated",
                      { ref: item.ref },
                    )
                  : `${item.ref}: ${item.error}`,
            },
            current: index + 1,
            total: operation.total,
            ...(item.status !== "FAILED" && item.status !== "DELETED"
              ? {
                  href:
                    "postId" in item
                      ? buildTelegramPostsUrl({
                          channelId,
                          postId: item.postId,
                        })
                      : `/telegram-posts/${encodeURIComponent(channelId)}/${item.status === "GROUP_CREATED" || item.status === "GROUP_UPDATED" ? "groups" : "hypotheses"}`,
                }
              : {}),
          }))}
        />
      ) : null}
      {active ? (
        <p className="text-xs text-neutral-400">
          {t("telegram.posts.import.draftBackground")}
        </p>
      ) : null}
      {active || readError ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={draft.checking || draft.busy}
            onClick={draft.refresh}
          >
            {t("common.refresh")}
          </Button>
          {operation && active ? (
            <Button
              type="button"
              variant="secondary"
              disabled={draft.busy}
              onClick={() => draft.cancel(operation.id)}
            >
              {t("telegram.posts.import.draftCancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
