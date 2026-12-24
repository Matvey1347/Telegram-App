import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

export type DealAccess = { edit: boolean; pay: boolean; remove: boolean };

/** What the server lets this member do with an opened deal. A member who may edit only their own deals is shown only those. */
export function dealAccess(access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined): DealAccess {
  const edit = workspaceCan(access, "adSales.sales.editOwn", "adSales.sales.editAny");
  return { edit, pay: edit && workspaceCan(access, "adSales.sales.registerPayment"),
    remove: workspaceCan(access, "adSales.sales.deleteOwn", "adSales.sales.deleteAny") };
}

export const useDealAccess = () => dealAccess(useAuth().workspace?.access);
