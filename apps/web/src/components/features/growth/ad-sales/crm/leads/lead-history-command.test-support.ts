import type {
  LeadHistoryCommandInput,
  LeadHistoryCommandReceipt,
  LeadPipelineProgress,
} from "@telegram-system/shared";

export function receiptFixture(
  sourceId: string,
  input: LeadHistoryCommandInput,
): LeadHistoryCommandReceipt {
  const generationId =
    input.kind === "START" ? crypto.randomUUID() : input.expectedGenerationId;
  return {
    id: crypto.randomUUID(),
    sourceId,
    clientCommandId: input.clientCommandId,
    kind: input.kind,
    generationId,
    acceptedAt: "2026-12-06T13:00:00.000Z",
    collection: generationId
      ? {
          sourceId,
          generationId,
          phase: "HISTORY_COLLECTION_ONLY",
          status: input.kind === "PAUSE" ? "PAUSED" : "RUNNING",
          cutoffAt: "2026-09-06T13:00:00.000Z",
          pages: 0,
          received: 0,
          coverage: "UNPROVEN",
          lastErrorCode: null,
          startedAt: "2026-12-06T13:00:00.000Z",
          completedAt: null,
        }
      : null,
    analysisEnabled: input.kind !== "PAUSE",
  };
}

export function controlsFixture(
  progress: LeadPipelineProgress,
): NonNullable<LeadPipelineProgress["controls"]> {
  const job = progress.collection;
  const active = Boolean(
    progress.admittedAiOperations ||
    progress.reconciliationPending ||
    progress.analysis.waiting ||
    progress.analysis.running,
  );
  return {
    canStart:
      !job ||
      (job.status === "COMPLETED" && !active && progress.analysisEnabled),
    canPause: Boolean(
      job && progress.analysisEnabled && (job.status === "RUNNING" || active),
    ),
    canResume: Boolean(
      job &&
      (job.status === "PAUSED" ||
        job.status === "FAILED" ||
        (job.status === "COMPLETED" && !progress.analysisEnabled)),
    ),
    restartRequired: false,
  };
}
