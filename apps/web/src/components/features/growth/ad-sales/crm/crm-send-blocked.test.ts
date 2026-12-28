import { expect, it, vi } from "vitest";
import { crmSendBlockedKey } from "./crm-send-blocked";
import en from "@/i18n/locales/en/common";
import ru from "@/i18n/locales/ru/common";

const environment = vi.hoisted(() => ({ isDevelopment: false, databaseEnvironment: "production" }));
vi.mock("@/config/public-env", () => ({ publicWebEnvironment: environment }));

const connected = { status: "connected" as const, isActive: true, crmSendEnabled: false };

it("names the actual reason instead of listing every possible one", () => {
  Object.assign(environment, { isDevelopment: false, databaseEnvironment: "production" });
  expect(crmSendBlockedKey(undefined)).toBe("crmSales.send.noAccount");
  expect(crmSendBlockedKey({ ...connected, status: "needs_code" })).toBe("crmSales.send.disconnected");
  expect(crmSendBlockedKey({ ...connected, isActive: false })).toBe("crmSales.send.inactive");
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.off");
});

it("does not call a connected account disconnected on localhost", () => {
  Object.assign(environment, { isDevelopment: true, databaseEnvironment: "local" });
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.localhost");
  expect(crmSendBlockedKey({ ...connected, status: "needs_code" })).toBe("crmSales.send.disconnected");
});

it("explains that sending is unavailable for this account, without describing every local chat as read-only", () => {
  expect(en["crmSales.send.localhost"]).toBe("The account is connected, but local sending is unavailable for this account. You can send messages on nexeloq.com if CRM sending is enabled.");
  expect(ru["crmSales.send.localhost"]).toBe("Аккаунт подключён, но локальная отправка для него недоступна. На nexeloq.com можно писать, если отправка из CRM включена.");
});
