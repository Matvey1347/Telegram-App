import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

type Access = Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined;

/** Channel catalog write actions, mirroring the keys the API requires. */
export function telegramChannelsPermissions(access: Access) {
  return {
    canCreate: workspaceCan(access, "channels.create"),
    canEdit: workspaceCan(access, "channels.editAny"),
    canDelete: workspaceCan(access, "channels.deleteAny"),
  };
}

/** External-channel ad analyses are advertising records. */
export function adAnalysisPermissions(access: Access) {
  return {
    canCreate: workspaceCan(access, "advertising.create"),
    canEdit: workspaceCan(access, "advertising.editAny"),
    canDelete: workspaceCan(access, "advertising.deleteAny"),
  };
}
