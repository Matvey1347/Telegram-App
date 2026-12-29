"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Upload } from "lucide-react";
import { Button, Modal } from "@/components/ui/primitives";
import { telegramChannelsApi, workspaceMembersApi } from "@/lib/api";
import { memberKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { telegramImportRowErrorText } from "@/lib/features/telegram/telegram-posts-i18n";
import { useI18n } from "@/providers/i18n-provider";
import { FileImportProgress } from "./file-import-progress";
import { useFileImportJob } from "./use-file-import-job";
import { ManagedPostsImportSource } from "./managed-posts-import-source";
import {
  parsePostGroupImportContent,
  postGroupsGptPrompt,
  type PostGroupImportRow,
} from "./post-groups-import-model";
import {
  ChannelImportNavigation,
  type ChannelImportMode,
} from "./channel-import-navigation";

export function PostGroupsImportModal({
  open,
  channelId,
  onClose,
  onImported,
  mode,
  onModeChange,
}: {
  open: boolean;
  channelId: string;
  onClose: () => void;
  onImported: () => Promise<void>;
  mode: ChannelImportMode;
  onModeChange: (mode: ChannelImportMode) => void;
}) {
  const { locale, t } = useI18n();
  const { pushToast } = useAppToast();
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const {
    run,
    isUnread,
    busy: importing,
    asking,
    running,
    error: importError,
    setError: setImportError,
  } = useFileImportJob(
    channelId,
    (groups: PostGroupImportRow[], key) =>
      telegramChannelsApi.importPostGroupsJob(channelId, groups, key),
    "telegram.posts.import.groupsError",
  );
  const shown = useRef(open);
  useEffect(() => {
    shown.current = open;
  }, [open]);
  const members = useQuery({
    queryKey: memberKeys.membersSelect(),
    queryFn: () => workspaceMembersApi.select(),
    enabled: open,
  });
  const parsed = useMemo(() => {
    if (!content.trim()) return { rows: [], error: "" };
    try {
      return { rows: parsePostGroupImportContent(content), error: "" };
    } catch (parseError) {
      return {
        rows: [],
        error:
          parseError instanceof Error
            ? parseError.message
            : t("telegram.posts.import.parseGroupsError"),
      };
    }
  }, [content, t]);
  const locked = isUnread(parsed.rows);
  // Also when the window comes back to a channel it left during an import.
  const shownError =
    importError ||
    (locked && !importing ? t("telegram.posts.import.unifiedUnread") : "");
  const knownMemberIds = new Set(
    (members.data || []).map((member) => member.id),
  );
  const unknownMember = parsed.rows.find(
    (row) =>
      row.createdByMemberId && !knownMemberIds.has(row.createdByMemberId),
  );
  const validationError =
    error ||
    parsed.error ||
    (unknownMember
      ? t("telegram.posts.import.memberMissing", {
          id: unknownMember.createdByMemberId,
        })
      : "");

  const reset = () => {
    setContent("");
    setFileName(null);
    setError("");
  };
  const readFile = async (file: File) => {
    try {
      setContent(await file.text());
      setFileName(file.name);
      setError("");
    } catch {
      setError(t("telegram.posts.support.fileReadError"));
    }
  };
  const importGroups = async () => {
    setError("");
    const { rows } = parsed;
    const end = await run(rows);
    if (!end) return;
    // The job layer refreshes the list too, so its failure stops nothing.
    await onImported().catch(() => undefined);
    if (end.status === "SUCCEEDED") {
      reset();
      // Another import window may be the open one by now.
      if (shown.current) onClose();
      return;
    }
    setContent(
      JSON.stringify(
        rows.filter((_, index) => !end.done.has(index)),
        null,
        2,
      ),
    );
    setFileName(null);
    const reason = end.failed[0]?.error ?? end.error;
    setImportError(
      [
        t(
          end.status === "CANCELLED"
            ? "telegram.posts.import.stopped"
            : "telegram.posts.import.result",
          { successful: end.done.size, failed: end.failedCount },
        ),
        reason ? telegramImportRowErrorText(reason, locale, t) : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  };
  const prompt = postGroupsGptPrompt(
    (members.data || []).map((member) => ({
      id: member.id,
      name: member.user.name,
    })),
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("telegram.posts.support.channelImport")}
      size="xl"
      loading={asking}
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-neutral-500">
            {t("telegram.posts.import.groupJsonHint")}
          </p>
          <Button
            type="button"
            loading={importing}
            disabled={
              !locked && (!parsed.rows.length || Boolean(validationError))
            }
            onClick={() => void importGroups()}
          >
            <Upload size={15} />
            {t("telegram.posts.import.groupsButton", {
              count: parsed.rows.length || 0,
            })}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <ChannelImportNavigation
          value={mode}
          onChange={onModeChange}
          disabled={importing}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              {t("telegram.posts.support.importGroups")}
            </h3>
            <p className="mt-0.5 text-xs text-neutral-400">
              {t("telegram.posts.import.groupHint")}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={importing}
            onClick={async () => {
              await navigator.clipboard.writeText(prompt);
              pushToast(t("telegram.posts.support.promptCopied"), "success");
            }}
          >
            <ClipboardList size={15} /> {t("telegram.posts.import.prompt")}
          </Button>
        </div>
        <ManagedPostsImportSource
          content={content}
          fileName={fileName}
          disabled={importing}
          locked={locked}
          onContent={(value) => {
            setContent(value);
            setFileName(null);
            setError("");
          }}
          onFile={(file) => void readFile(file)}
          onClear={reset}
          onCopyContent={() => void navigator.clipboard.writeText(content)}
        />
        {validationError ? (
          <p className="rounded-lg border border-rose-800/70 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
            {validationError}
          </p>
        ) : null}
        <FileImportProgress job={running} />
        {shownError ? (
          <p
            role="alert"
            className="rounded-lg border border-rose-800/70 bg-rose-950/30 px-3 py-2 text-sm text-rose-200"
          >
            {shownError}
          </p>
        ) : null}
        {parsed.rows.length && !validationError ? (
          <div className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-neutral-800 bg-neutral-950 p-2">
            {parsed.rows.map((row, index) => {
              const member = members.data?.find(
                (item) => item.id === row.createdByMemberId,
              );
              return (
                <div
                  key={`${row.title}:${index}`}
                  className="flex items-center gap-3 rounded-md border border-neutral-800 bg-neutral-900 px-3 py-2"
                >
                  <span className="text-lg">{row.icon || "◌"}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">
                      {row.title}
                    </p>
                    <p className="truncate text-xs text-neutral-500">
                      {member?.user.name ||
                        t("telegram.posts.import.currentMember")}
                      {row.description ? ` · ${row.description}` : ""}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
