import { readDurableCommandSnapshot, compareAndStoreDurableCommandSnapshot } from "@/lib/durable-command-pointer";
import type { LeadHistoryCommandInput } from "@telegram-system/shared";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";

const commandKey = (scope: ApiRequestScope, sourceId: string) =>
  `lead-history-command-v1:${JSON.stringify([scope.workspaceId, scope.actorId, sourceId])}`;
const commandChangedEvent = "lead-history-command-changed";
export function subscribeLeadHistoryCommand(listener: () => void) {
  window.addEventListener(commandChangedEvent, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(commandChangedEvent, listener);
    window.removeEventListener("storage", listener);
  };
}
function notifyCommandChanged() {
  window.dispatchEvent(new Event(commandChangedEvent));
}

export function leadHistoryCommandSnapshot(
  scope: ApiRequestScope,
  sourceId: string,
): string | null | undefined {
  return readDurableCommandSnapshot(commandKey(scope, sourceId));
}

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Only a retry pointer, not a form draft. Never dispatch without durable identity. */
export function readLeadHistoryCommand(
  scope: ApiRequestScope,
  sourceId: string,
): LeadHistoryCommandInput | null {
  return parseLeadHistoryCommand(leadHistoryCommandSnapshot(scope, sourceId));
}

export function parseLeadHistoryCommand(
  raw: string | null | undefined,
): LeadHistoryCommandInput | null {
  if (raw === undefined)
    throw new Error("Lead History command storage unavailable.");
  if (raw === null) return null;
  const input = JSON.parse(raw) as Partial<LeadHistoryCommandInput> | null;
  if (
    !input ||
    typeof input.clientCommandId !== "string" ||
    !uuidV4.test(input.clientCommandId) ||
    (input.kind !== "START" &&
      input.kind !== "PAUSE" &&
      input.kind !== "RESUME") ||
    (input.expectedGenerationId !== null &&
      typeof input.expectedGenerationId !== "string")
  )
    throw new Error("Invalid pending Lead History command.");
  return {
    clientCommandId: input.clientCommandId,
    kind: input.kind,
    expectedGenerationId: input.expectedGenerationId,
  };
}

export function persistLeadHistoryCommand(
  scope: ApiRequestScope,
  sourceId: string,
  input: LeadHistoryCommandInput,
) {
  assertActiveRequestScope(scope);
  if (readLeadHistoryCommand(scope, sourceId))
    throw new Error("A Lead History command still awaits verification.");
  const key = commandKey(scope, sourceId);
  const raw = JSON.stringify(input);
  try {
    compareAndStoreDurableCommandSnapshot(key, null, raw);
  } finally {
    notifyCommandChanged();
  }
}

export function clearLeadHistoryCommand(
  scope: ApiRequestScope,
  sourceId: string,
  input: LeadHistoryCommandInput,
) {
  assertActiveRequestScope(scope);
  const persisted = readLeadHistoryCommand(scope, sourceId);
  if (!persisted || persisted.clientCommandId !== input.clientCommandId) return;
  if (JSON.stringify(persisted) !== JSON.stringify(input))
    throw new Error("Pending Lead History command payload changed.");
  try {
    const raw = leadHistoryCommandSnapshot(scope, sourceId);
    if (typeof raw !== "string" || JSON.stringify(parseLeadHistoryCommand(raw)) !== JSON.stringify(input)) throw new Error("Pending Lead History command changed.");
    compareAndStoreDurableCommandSnapshot(commandKey(scope, sourceId), raw, null);
    if (
      readLeadHistoryCommand(scope, sourceId)?.clientCommandId ===
      input.clientCommandId
    )
      throw new Error("Could not clear confirmed Lead History command.");
  } finally {
    notifyCommandChanged();
  }
}
