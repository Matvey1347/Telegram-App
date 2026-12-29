import { PROMOTION_SCHEDULE_KEYS } from "@telegram-system/shared";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

/**
 * What the reader may change in promotions and folders, as the API guards it.
 * A promotion does not say whose it is, so an own-records right shows the
 * actions and the API refuses somebody else's record.
 */
export function usePromotionAccess() {
  const access = useAuth().workspace?.access;
  const edit = workspaceCan(access, "advertising.editAny", "advertising.editOwn");
  const schedule = edit && workspaceCan(access, ...PROMOTION_SCHEDULE_KEYS);
  return {
    create: workspaceCan(access, "advertising.create"),
    edit,
    remove: workspaceCan(access, "advertising.deleteAny", "advertising.deleteOwn"),
    schedule,
    expense: edit && workspaceCan(access, "finance.create"),
    editPromo: workspaceCan(access, "advertising.editAny"),
  };
}
