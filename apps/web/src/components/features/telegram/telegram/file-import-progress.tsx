"use client";

import type { WorkspaceJob } from "@telegram-system/shared";
import { WorkspaceJobProgress } from "@/components/ui/workspace-job-progress";
import { useI18n } from "@/providers/i18n-provider";

/** Says that the window may be closed while the server imports the file. */
export function FileImportProgress({ job }: { job: WorkspaceJob | null }) {
  const { t } = useI18n();
  if (!job) return null;
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm text-neutral-300">
        {t("telegram.posts.import.unifiedAccepted")}
      </p>
      <WorkspaceJobProgress summary={job} />
    </div>
  );
}
