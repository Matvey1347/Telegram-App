import type { InternalAxiosRequestConfig } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramInviteLinkOptionLabel } from "@/lib/features/telegram/telegram-invite-link-options";
import { resolveRouteTabIdentity } from "@/lib/tab-identity";
import { API_MUTATION_EVENT, api, apiErrorMessage } from "./api-client";

vi.mock("./production-confirmation", () => ({
  productionActionHeaders: async () => undefined,
}));

const failure = (response?: object) =>
  Object.assign(new Error("fail"), { isAxiosError: true, response });

describe("texts outside React follow the interface language", () => {
  const original = api.defaults.adapter;
  afterEach(() => {
    api.defaults.adapter = original;
    document.documentElement.lang = "";
  });

  it("explains a failed request in Russian and in English", () => {
    document.documentElement.lang = "ru";
    expect(apiErrorMessage(new Error("x"))).toBe("Что-то пошло не так. Попробуйте ещё раз.");
    expect(apiErrorMessage(failure())).toBe(
      "Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.",
    );
    expect(apiErrorMessage(failure({ status: 429, data: { message: "AI_BUDGET_RATE_LIMITED" } }))).toBe(
      "Слишком много запросов к ИИ за минуту. Подождите минуту и повторите.",
    );
    document.documentElement.lang = "en";
    expect(apiErrorMessage(new Error("x"))).toBe("Something went wrong. Please try again.");
  });

  it("keeps the reason the server gave", () => {
    document.documentElement.lang = "ru";
    expect(apiErrorMessage(failure({ status: 400, data: { message: "Канал занят" } }))).toBe("Канал занят");
  });

  it("announces a failed save without a server reason in Russian", async () => {
    document.documentElement.lang = "ru";
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      Promise.reject(Object.assign(failure({ status: 502, data: { code: "X" }, config }), { config }));
    const messages: Array<string | undefined> = [];
    const listen = (event: Event) => {
      const { phase, message } = (event as CustomEvent<{ phase: string; message?: string }>).detail;
      if (phase === "error") messages.push(message);
    };
    window.addEventListener(API_MUTATION_EVENT, listen);
    await api.post("/save").catch(() => undefined);
    window.removeEventListener(API_MUTATION_EVENT, listen);
    expect(messages).toEqual(["Запрос не выполнен."]);
  });

  it("names what an invite link is used for", () => {
    const link = { name: "Весна", isDefaultForChannel: true, isDefaultForMutualPromotion: true } as never;
    document.documentElement.lang = "ru";
    expect(telegramInviteLinkOptionLabel(link)).toBe("Весна · Основная · ВП");
    document.documentElement.lang = "en";
    expect(telegramInviteLinkOptionLabel(link)).toBe("Весна · Default · VP");
  });

  it("names the browser tab in the interface language", () => {
    const title = (pathname: string, locale: string) =>
      resolveRouteTabIdentity({ pathname, searchParams: null, locale }).title;
    expect(title("/telegram-bots", "ru")).toBe("Боты · Telegram System");
    expect(title("/telegram-bots", "uk")).toBe("Боти · Telegram System");
    expect(title("/telegram-bots", "en")).toBe("Bots · Telegram System");
    expect(title("/accounts", "ru")).toBe("Счета · Telegram System");
    expect(title("/accounts", "en")).toBe("Accounts · Telegram System");
    expect(title("/telegram-user-accounts", "ru")).toBe("Аккаунты · Telegram System");
    expect(title("/telegram-posts/1/ai-posting", "ru")).toBe("AI Posting · Telegram System");
  });
});
