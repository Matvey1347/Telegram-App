import { expect, it } from "vitest";
import { crmSendBlockedKey } from "./crm-send-blocked";
import en from "@/i18n/locales/en/common";
import ru from "@/i18n/locales/ru/common";

const connected = { status: "connected" as const, isActive: true, crmSendEnabled: false };

it("names the actual reason instead of listing every possible one", () => {
  expect(crmSendBlockedKey(undefined)).toBe("crmSales.send.noAccount");
  expect(crmSendBlockedKey({ ...connected, status: "needs_code" })).toBe("crmSales.send.disconnected");
  expect(crmSendBlockedKey({ ...connected, isActive: false })).toBe("crmSales.send.inactive");
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.off");
});

it("uses the account's transport state to explain local sending restrictions", () => {
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.off");
  expect(crmSendBlockedKey({ ...connected, localStandLogin: true })).toBe("crmSales.send.localhost");
  expect(crmSendBlockedKey({ ...connected, loginClosedReason: "transport_closed" })).toBe("crmSales.send.transportClosed");
  expect(crmSendBlockedKey({ ...connected, status: "disabled", isActive: false, loginClosedReason: "transport_closed" })).toBe("crmSales.send.transportClosed");
  expect(crmSendBlockedKey({ ...connected, status: "needs_code" })).toBe("crmSales.send.disconnected");
});

it("explains that sending is unavailable for this account, without describing every local chat as read-only", () => {
  expect(en["crmSales.send.localhost"]).toBe("The account is connected, but sending is unavailable for this account on this server.");
  expect(ru["crmSales.send.localhost"]).toBe("Аккаунт подключён, но отправка для него на этом сервере недоступна.");
});
