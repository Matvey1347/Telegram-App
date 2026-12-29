import type { EffectiveWorkspaceAccess, TelegramAdSale } from "@telegram-system/shared";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { workspaceMembersApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { memberKeys } from "@/lib/query-keys";

export type DealAccess = { edit: boolean; pay: boolean; remove: boolean };

/**
 * What the server lets this member do with an opened deal. A member who may edit only their own deals is shown
 * only those; one who may delete only their own can see others' too, so `own` decides there.
 */
export function dealAccess(access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined, own: boolean): DealAccess {
  const edit = workspaceCan(access, "adSales.sales.editOwn", "adSales.sales.editAny");
  // Deleting a deal takes its payments along, so the server asks for the money right here too.
  const money = workspaceCan(access, "adSales.sales.registerPayment");
  return { edit, pay: edit && money,
    remove: money && (workspaceCan(access, "adSales.sales.deleteAny") || own && workspaceCan(access, "adSales.sales.deleteOwn")) };
}

/** What this member may do on the deals page: start a sale, record paid leads, and act on each listed deal. */
export function useDealListAccess() {
  const access = useAuth().workspace?.access;
  const deletesOnlyOwn = workspaceCan(access, "adSales.sales.deleteOwn") && !workspaceCan(access, "adSales.sales.deleteAny");
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select(), enabled: deletesOnlyOwn });
  const me = members.data?.find((member) => member.isCurrentUser)?.id;
  return {
    create: workspaceCan(access, "adSales.sales.create"),
    pay: dealAccess(access, false).pay,
    forSale: (sale: Pick<TelegramAdSale, "assignedMemberId">) => dealAccess(access, Boolean(me) && me === sale.assignedMemberId),
  };
}

export function useDealAccess(sale: Pick<TelegramAdSale, "assignedMemberId">) {
  const access = useAuth().workspace?.access;
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select() });
  const me = members.data?.find((member) => member.isCurrentUser)?.id;
  return dealAccess(access, Boolean(me) && me === sale.assignedMemberId);
}
