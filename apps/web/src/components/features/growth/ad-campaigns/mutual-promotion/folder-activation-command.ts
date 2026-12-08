import type { ApiRequestScope } from "@/lib/http/api-client";
import { readDurableCommandPointer, persistDurableCommandPointer, clearDurableCommandPointer } from "@/lib/durable-command-pointer";

const commandKey = (scope: ApiRequestScope, folderId: string) =>
  `folder-activation-command:${JSON.stringify([scope.workspaceId, scope.actorId, folderId])}`;

export function folderActivationCommandId(scope: ApiRequestScope, folderId: string) {
  const key=commandKey(scope,folderId);
  const id=readDurableCommandPointer(key)??crypto.randomUUID();
  persistDurableCommandPointer(key,id);
  return id;
}

export function clearFolderActivationCommand(scope: ApiRequestScope, folderId: string, clientCommandId: string) {
  try { clearDurableCommandPointer(commandKey(scope,folderId),clientCommandId); }
  catch { /* The saved server receipt remains available to recovery. */ }
}
