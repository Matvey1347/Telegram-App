import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

type Access = Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined;

/** Money write actions, mirroring the keys the finance services require (archiving and restoring an account are edits). */
export function financePermissions(access: Access) {
  return {
    canCreate: workspaceCan(access, "finance.create"),
    canEdit: workspaceCan(access, "finance.editAny", "finance.editOwn"),
    canDelete: workspaceCan(access, "finance.deleteAny", "finance.deleteOwn"),
    canManageCategories: workspaceCan(access, "finance.manage"),
  };
}
