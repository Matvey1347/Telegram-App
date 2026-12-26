import { ServiceUnavailableException } from "@nestjs/common";

/**
 * Task 10129: replacing or restoring Finance data loses payment history and
 * merchant/category links. The pause ends with the change that keeps them.
 */
export function assertFinanceReplacementAvailable(): void {
  throw new ServiceUnavailableException({
    code: "FINANCE_REPLACEMENT_PAUSED",
    message:
      "Replacing data and rolling back imports are temporarily unavailable. Your data was not changed.",
  });
}
