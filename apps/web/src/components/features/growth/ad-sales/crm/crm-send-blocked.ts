import type { TelegramUserAccount } from "@/lib/api";
import { publicWebEnvironment } from "@/config/public-env";

type SendAccount = Pick<TelegramUserAccount, "status" | "isActive" | "crmSendEnabled">;

/** The one reason this Telegram account cannot write from here, as a translation key. */
export function crmSendBlockedKey(account: SendAccount | undefined) {
  if (!account) return "crmSales.send.noAccount" as const;
  if (account.status !== "connected") return "crmSales.send.disconnected" as const;
  if (!account.isActive) return "crmSales.send.inactive" as const;
  // Local manual sending can be enabled per account; this reason is shown when sending is unavailable.
  const local = publicWebEnvironment.isDevelopment && publicWebEnvironment.databaseEnvironment === "local";
  return local ? "crmSales.send.localhost" as const : "crmSales.send.off" as const;
}
