import type { CrmManualSalesStatus } from '@telegram-system/shared';

/** NULL is unexamined; false means the person has since left the folder. */
export function planLeadsFolderStatus(input: {
  inFolder: boolean;
  processed: boolean | null;
  status: CrmManualSalesStatus | null;
  changedAt: Date | null;
  merged: boolean;
}): { processed: boolean | null; assign: boolean } {
  if (!input.inFolder) {
    return {
      processed: input.processed === true ? false : input.processed,
      assign: false,
    };
  }
  if (input.merged || input.processed === true) {
    return { processed: input.processed, assign: false };
  }
  return {
    processed: true,
    assign:
      input.status === null &&
      (input.processed === false || input.changedAt === null),
  };
}
