import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";

/** UI mirror of the API check: owner or any one of the given permission keys. */
export function workspaceCan(
  access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined,
  ...keys: string[]
) {
  if (!access) return false;
  if (access.isOwner) return true;
  return keys.some((key) => access.permissionKeys.includes(key));
}
