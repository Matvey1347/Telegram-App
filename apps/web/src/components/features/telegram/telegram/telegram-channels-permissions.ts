import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

type Access = Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined;

/** Channel catalog write actions, mirroring the keys the API requires. */
export function telegramChannelsPermissions(access: Access) {
  return {
    canCreate: workspaceCan(access, "channels.create"),
    canEdit: workspaceCan(access, "channels.editAny"),
    canDelete: workspaceCan(access, "channels.deleteAny"),
    /** The API gives traffic figures only with both. */
    canSeeIntake: workspaceCan(access, "dashboard.view") && workspaceCan(access, "advertising.view"),
  };
}

/** External-channel ad analyses are advertising records, owned by their assigned member. */
export function adAnalysisPermissions(access: Access, userId?: string) {
  const allowed = (
    analysis: { assignedMember?: { userId: string } | null } | null | undefined,
    own: string,
    any: string,
  ) =>
    workspaceCan(access, any) ||
    (!!userId && analysis?.assignedMember?.userId === userId && workspaceCan(access, own));
  type Analysis = Parameters<typeof allowed>[0];
  return {
    canCreate: workspaceCan(access, "advertising.create"),
    canEdit: (analysis: Analysis) => allowed(analysis, "advertising.editOwn", "advertising.editAny"),
    canDelete: (analysis: Analysis) => allowed(analysis, "advertising.deleteOwn", "advertising.deleteAny"),
  };
}
export type AdAnalysisPermissions = ReturnType<typeof adAnalysisPermissions>;
