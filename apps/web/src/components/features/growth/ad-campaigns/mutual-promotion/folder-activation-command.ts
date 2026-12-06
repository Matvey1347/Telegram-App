import type { ApiRequestScope } from "@/lib/http/api-client";

// This is a retry pointer, not a form draft. Keep no publication data in browser storage.
const memory = new Map<string, string>();
const commandKey = (scope: ApiRequestScope, folderId: string) =>
  `folder-activation-command:${JSON.stringify([scope.workspaceId, scope.actorId, folderId])}`;

export function folderActivationCommandId(
  scope: ApiRequestScope,
  folderId: string,
) {
  const key = commandKey(scope, folderId);
  let existing = memory.get(key);
  try {
    existing = window.sessionStorage.getItem(key) ?? existing;
  } catch {
    // Keep an in-memory retry pointer when browser storage is unavailable.
  }
  const id = existing ?? crypto.randomUUID();
  memory.set(key, id);
  try {
    window.sessionStorage.setItem(key, id);
  } catch {
    // A same-tab retry still uses the in-memory ID.
  }
  return id;
}

export function clearFolderActivationCommand(
  scope: ApiRequestScope,
  folderId: string,
  clientCommandId: string,
) {
  const key = commandKey(scope, folderId);
  if (memory.get(key) === clientCommandId) memory.delete(key);
  try {
    if (window.sessionStorage.getItem(key) === clientCommandId) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Nothing persisted to clear.
  }
}
