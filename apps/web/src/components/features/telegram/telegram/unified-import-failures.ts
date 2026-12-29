import type {
  TelegramUnifiedImportManifest,
  TelegramUnifiedImportSectionResult,
  WorkspaceJobStepFailure,
} from "@telegram-system/shared";

export type UnifiedImportFailures = Partial<
  Record<
    TelegramUnifiedImportSectionResult["key"],
    TelegramUnifiedImportSectionResult["failed"]
  >
>;

const DELETIONS = {
  post: "posts",
  hypothesis: "hypotheses",
  group: "groups",
} as const;

/** Puts each failed step of the import job at the row it is about. */
export function unifiedImportFailures(
  manifest: TelegramUnifiedImportManifest,
  failures: WorkspaceJobStepFailure[],
  reason: (failure: WorkspaceJobStepFailure) => string,
): UnifiedImportFailures {
  const result: UnifiedImportFailures = {};
  for (const failure of failures) {
    const [kind, ...rest] = failure.stepKey.split(":");
    const key =
      kind === "delete"
        ? DELETIONS[rest[0] as keyof typeof DELETIONS]
        : (kind as TelegramUnifiedImportSectionResult["key"]);
    const row =
      key === "schedule" ? manifest.schedule?.[Number(rest[0])] : undefined;
    const ref =
      kind === "delete"
        ? failure.stepKey
        : (row?.postRef ?? row?.postId ?? rest.join(":"));
    (result[key] ??= []).push({ ref, error: reason(failure) });
  }
  return result;
}
