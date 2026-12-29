"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Copy, FileUp } from "lucide-react";
import { Button, Modal } from "@/components/ui/primitives";
import { telegramChannelsApi } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { useI18n } from "@/providers/i18n-provider";
import { telegramImportRowErrorText } from "@/lib/features/telegram/telegram-posts-i18n";
import {
  ManagedPostsGroupConfirmation,
  ManagedPostsGroupSelect,
  ManagedPostsImportSource,
} from "./managed-posts-import-source";
import { FileImportProgress } from "./file-import-progress";
import { useFileImportJob, type FileImportEnd } from "./use-file-import-job";
import { ManagedPostsImportWorkspace } from "./managed-posts-import-workspace";
import { buildManagedPostInternalLinks } from "./managed-post-internal-links-notice";
import {
  ChannelImportNavigation,
  type ChannelImportMode,
} from "./channel-import-navigation";
import {
  ManagedPostsImportErrors,
  ManagedPostsImportStats,
} from "./managed-posts-import-summary";
import {
  editableRowsToJsonContent,
  editableRowToImportRow,
  applyGroupToEditableImportRows,
  gptImportPromptFormat,
  normalizeImportRows,
  removeEditableImportRow,
  rowIndicesForTab,
  rowToEditable,
  selectionAfterEditableRowUpdate,
  type EditableImportRow,
  type ImportRowTab,
} from "./managed-posts-import-model";

export {
  editableRowsToJsonContent,
  editableRowToImportRow,
  normalizeImportRows,
  removeEditableImportRow,
  rowToEditable,
} from "./managed-posts-import-model";
const noGroupValue = "__no_group__";
const MAX_IMPORT_ROWS = 300;

export function ManagedPostsImportModal({
  open,
  onClose,
  channelId,
  channelTitle,
  channelPhotoUrl,
  channelTelegramChatId,
  captionLengthMax = 1024,
  messageLengthMax = 4096,
  mode,
  onModeChange,
}: {
  open: boolean;
  onClose: () => void;
  channelId: string;
  channelTitle?: string;
  channelPhotoUrl?: string | null;
  channelTelegramChatId?: string | null;
  captionLengthMax?: number;
  messageLengthMax?: number;
  mode: ChannelImportMode;
  onModeChange: (mode: ChannelImportMode) => void;
}) {
  const { locale, t } = useI18n();
  const { pushToast } = useAppToast();
  const [postGroupId, setPostGroupId] = useState<string>();
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const {
    run: importOnServer,
    isUnread,
    busy: importing,
    asking,
    running,
    error: localError,
    setError: setLocalError,
  } = useFileImportJob(
    channelId,
    (rows: ReturnType<typeof editableRowToImportRow>[], key) =>
      telegramChannelsApi.importManagedPostsJob(
        channelId,
        { postGroupId: importGroupId, rows },
        key,
      ),
    "telegram.posts.import.postsError",
  );
  const importGroupId =
    !postGroupId || postGroupId === noGroupValue ? null : postGroupId;
  const [editableRows, setEditableRows] = useState<EditableImportRow[]>([]);
  const [selectedRowIndex, setSelectedRowIndex] = useState(0);
  const [result, setResult] = useState<{
    successful: number;
    failed: number;
    errors: FileImportEnd["failed"];
  } | null>(null);
  const [activeTab, setActiveTab] = useState<ImportRowTab>("new");
  const shown = useRef(open);
  useEffect(() => {
    shown.current = open;
  }, [open]);

  const postGroups = useQuery({
    queryKey: telegramPostKeys.postGroups(channelId),
    queryFn: () => telegramChannelsApi.postGroupSummaries(channelId),
    enabled: open && Boolean(channelId) && editableRows.length > 0,
  });

  const referencedPostIds = useMemo(
    () => [
      ...new Set(
        editableRows.flatMap((row) =>
          buildManagedPostInternalLinks(row.text).map((link) => link.targetId),
        ),
      ),
    ],
    [editableRows],
  );
  const referencedPosts = useQuery({
    queryKey: ["telegram-managed-post-lookup", channelId, referencedPostIds],
    queryFn: () =>
      telegramChannelsApi.lookupManagedPosts(channelId, referencedPostIds),
    enabled:
      open &&
      Boolean(channelId) &&
      referencedPostIds.length > 0 &&
      referencedPostIds.length <= 1_000,
  });

  const groupOptions = useMemo(
    () => [
      { value: noGroupValue, label: t("telegram.posts.import.noGroup") },
      ...(postGroups.data ?? []).map((group) => {
        const presentation = group.iconPresentation;
        return {
          value: group.id,
          label: group.title,
          iconEmoji:
            presentation?.type === "unicode" ? presentation.value : undefined,
          iconUrl:
            presentation?.type === "image" ? presentation.url : undefined,
          iconFallback: group.title,
        };
      }),
    ],
    [postGroups.data],
  );

  const importRows = useMemo(
    () => editableRows.map(editableRowToImportRow),
    [editableRows],
  );
  const importableRowIndices = useMemo(
    () => editableRows.flatMap((row, index) => (row.imported ? [] : [index])),
    [editableRows],
  );
  const visibleRowIndices = useMemo(
    () => rowIndicesForTab(editableRows, activeTab),
    [activeTab, editableRows],
  );
  const tabCounts = useMemo(
    () => ({
      new: rowIndicesForTab(editableRows, "new").length,
      imported: rowIndicesForTab(editableRows, "imported").length,
    }),
    [editableRows],
  );
  const locked = isUnread(
    importableRowIndices.map((index) => importRows[index]),
    importGroupId,
  );
  // Also when the window comes back to a channel it left during an import.
  const shownError =
    localError ||
    (locked && !importing ? t("telegram.posts.import.unifiedUnread") : "");
  const canImport = Boolean(channelId) && importableRowIndices.length > 0;

  const selectTab = (tab: ImportRowTab) => {
    setActiveTab(tab);
    setSelectedRowIndex(rowIndicesForTab(editableRows, tab)[0] ?? 0);
  };

  const updateEditableRow = (
    index: number,
    patch: Partial<EditableImportRow>,
  ) => {
    setResult(null);
    setEditableRows((rows) => {
      const nextRows = rows.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      );
      setContent(editableRowsToJsonContent(nextRows));
      setFileName(null);
      const nextSelection = selectionAfterEditableRowUpdate(
        nextRows,
        activeTab,
        index,
        patch,
      );
      setActiveTab(nextSelection.tab);
      setSelectedRowIndex(nextSelection.selectedRowIndex);
      return nextRows;
    });
  };

  const deleteEditableRow = (index: number) => {
    const nextRows = removeEditableImportRow(editableRows, index);
    setResult(null);
    setEditableRows(nextRows);
    setContent(editableRowsToJsonContent(nextRows));
    setFileName(null);
    const nextVisibleRows = rowIndicesForTab(nextRows, activeTab);
    setSelectedRowIndex(nextVisibleRows[0] ?? 0);
  };

  const applyImportContent = (
    nextContent: string,
    nextFileName: string | null,
  ) => {
    setPostGroupId(undefined);
    setContent(nextContent);
    setFileName(nextFileName);
    const nextRows = normalizeImportRows(nextContent, nextFileName).map(
      rowToEditable,
    );
    const nextTab: ImportRowTab = rowIndicesForTab(nextRows, "new").length
      ? "new"
      : "imported";
    setEditableRows(nextRows);
    setActiveTab(nextTab);
    setSelectedRowIndex(rowIndicesForTab(nextRows, nextTab)[0] ?? 0);
    setResult(null);
  };

  const runImport = async () => {
    setResult(null);
    const indexes = importableRowIndices;
    const end = await importOnServer(
      indexes.map((index) => importRows[index]),
      importGroupId,
    );
    if (!end) return;
    if (end.status === "SUCCEEDED") {
      applyImportContent("", null);
      // Another import window may be the open one by now.
      if (shown.current) onClose();
      return;
    }
    const nextRows = editableRows.map((row, index) =>
      end.done.has(indexes.indexOf(index)) ? { ...row, imported: true } : row,
    );
    setEditableRows(nextRows);
    setContent(editableRowsToJsonContent(nextRows));
    setFileName(null);
    setActiveTab("new");
    setSelectedRowIndex(rowIndicesForTab(nextRows, "new")[0] ?? 0);
    setResult({
      successful: end.done.size,
      failed: end.failedCount,
      errors: end.failed.map(({ index, error }) => ({
        index: indexes[index],
        error,
      })),
    });
    const counts = { successful: end.done.size, failed: end.failedCount };
    setLocalError(
      end.status === "CANCELLED"
        ? t("telegram.posts.import.stopped", counts)
        : end.error && !end.failed.length
          ? telegramImportRowErrorText(end.error, locale, t)
          : `${t("telegram.posts.import.complete", counts)} ${t("telegram.posts.import.failedRowsHint")}`,
    );
  };
  const handleFile = async (file?: File | null) => {
    if (!file) return;
    setLocalError("");
    applyImportContent(await file.text(), file.name);
  };

  const close = () => {
    if (!importing) {
      setLocalError("");
      setResult(null);
    }
    onClose();
  };

  const submit = () => {
    setLocalError("");
    setResult(null);
    if (!importRows.length) {
      setLocalError(t("telegram.posts.import.dataRequired"));
      return;
    }
    if (importableRowIndices.length > MAX_IMPORT_ROWS) {
      setLocalError(
        t("telegram.posts.import.tooManyRows", { count: MAX_IMPORT_ROWS }),
      );
      return;
    }
    void runImport();
  };

  const copyPromptFormat = async () => {
    try {
      await navigator.clipboard.writeText(gptImportPromptFormat);
      pushToast(t("telegram.posts.import.promptCopied"), "success");
    } catch {
      pushToast(t("telegram.posts.import.promptCopyError"), "error");
    }
  };

  const copyImportContent = async () => {
    try {
      await navigator.clipboard.writeText(content);
      pushToast(t("telegram.posts.import.dataCopied"), "success");
    } catch {
      pushToast(t("telegram.posts.import.dataCopyError"), "error");
    }
  };

  const confirmGroupChange = () => {
    if (!pendingGroupId) return;
    const nextGroupId = pendingGroupId === noGroupValue ? null : pendingGroupId;
    const nextRows = applyGroupToEditableImportRows(editableRows, nextGroupId);
    setPostGroupId(pendingGroupId);
    setEditableRows(nextRows);
    setContent(editableRowsToJsonContent(nextRows));
    setFileName(null);
    setResult(null);
    setPendingGroupId(null);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t("telegram.posts.support.channelImport")}
      size="xl"
      loading={asking}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {editableRows.length ? (
            <Button
              type="button"
              variant="secondary"
              onClick={close}
              disabled={asking}
            >
              {t("common.close")}
            </Button>
          ) : null}
          <Button
            type="button"
            loading={importing}
            onClick={submit}
            disabled={!canImport || importing}
            title={
              !importableRowIndices.length
                ? t("telegram.posts.import.allImported")
                : undefined
            }
          >
            <span className="inline-flex items-center gap-2">
              <FileUp size={15} />
              {!importableRowIndices.length
                ? t("telegram.posts.import.allImported")
                : t("telegram.posts.import.importButton")}
            </span>
          </Button>
        </div>
      }
    >
      <div className="mb-4">
        <ChannelImportNavigation
          value={mode}
          onChange={onModeChange}
          disabled={importing}
        />
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              {t("telegram.posts.import.posts")}
            </h3>
            <p className="mt-0.5 text-xs text-neutral-400">
              {t("telegram.posts.import.importHint")}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={importing}
            onClick={() => void copyPromptFormat()}
            title={t("telegram.posts.import.copyPrompt")}
            aria-label={t("telegram.posts.import.copyPrompt")}
          >
            <ClipboardList size={15} />
            <span>{t("telegram.posts.import.prompt")}</span>
            <Copy size={13} />
          </Button>
        </div>
        <ManagedPostsImportSource
          content={content}
          fileName={fileName}
          disabled={importing}
          locked={locked}
          onContent={(nextContent) => applyImportContent(nextContent, null)}
          onFile={(file) => void handleFile(file)}
          onClear={() => applyImportContent("", null)}
          onCopyContent={() => void copyImportContent()}
        />

        {editableRows.length ? (
          <ManagedPostsGroupSelect
            value={postGroupId}
            options={groupOptions}
            loading={postGroups.isLoading}
            disabled={importing || locked}
            error={Boolean(postGroups.error)}
            onChange={setPendingGroupId}
          />
        ) : null}

        {editableRows.length ? (
          <ManagedPostsImportStats
            parsed={editableRows.length}
            successful={result?.successful ?? 0}
            errors={result?.failed ?? 0}
          />
        ) : null}

        {editableRows.length ? (
          <ManagedPostsImportWorkspace
            rows={editableRows}
            visibleRowIndices={visibleRowIndices}
            selectedRowIndex={selectedRowIndex}
            activeTab={activeTab}
            tabCounts={tabCounts}
            disabled={importing || locked}
            channelId={channelId}
            channelTitle={channelTitle}
            channelPhotoUrl={channelPhotoUrl}
            channelTelegramChatId={channelTelegramChatId}
            captionLengthMax={captionLengthMax}
            messageLengthMax={messageLengthMax}
            referencedPosts={referencedPosts.data?.items ?? []}
            groupOptions={groupOptions}
            onUpdateRow={updateEditableRow}
            onDeleteRow={deleteEditableRow}
            onSelectRow={setSelectedRowIndex}
            onSelectTab={selectTab}
          />
        ) : null}
        <ManagedPostsImportErrors
          rows={result?.errors ?? []}
          count={result?.failed ?? 0}
        />
        <FileImportProgress job={running} />

        {shownError ? (
          <p
            role="alert"
            className="rounded-lg border border-rose-800/70 bg-rose-950/25 p-3 text-sm text-rose-200"
          >
            {shownError}
          </p>
        ) : null}
      </div>
      <ManagedPostsGroupConfirmation
        option={
          groupOptions.find((option) => option.value === pendingGroupId) ?? null
        }
        rowCount={editableRows.length}
        onClose={() => setPendingGroupId(null)}
        onConfirm={confirmGroupChange}
      />
    </Modal>
  );
}
