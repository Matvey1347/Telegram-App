import { expect, it, vi } from "vitest";
import { crmSendBlockedKey } from "./crm-send-blocked";

const environment = vi.hoisted(() => ({ isDevelopment: false, databaseEnvironment: "production" }));
vi.mock("@/config/public-env", () => ({ publicWebEnvironment: environment }));

const connected = { status: "connected" as const, isActive: true, crmSendEnabled: false };

it("names the actual reason instead of listing every possible one", () => {
  Object.assign(environment, { isDevelopment: false, databaseEnvironment: "production" });
  expect(crmSendBlockedKey(undefined)).toBe("crmSales.send.noAccount");
  expect(crmSendBlockedKey({ ...connected, status: "disconnected" })).toBe("crmSales.send.disconnected");
  expect(crmSendBlockedKey({ ...connected, isActive: false })).toBe("crmSales.send.inactive");
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.off");
});

it("does not call a connected account disconnected on localhost", () => {
  Object.assign(environment, { isDevelopment: true, databaseEnvironment: "local" });
  expect(crmSendBlockedKey(connected)).toBe("crmSales.send.localhost");
  expect(crmSendBlockedKey({ ...connected, status: "disconnected" })).toBe("crmSales.send.disconnected");
});
