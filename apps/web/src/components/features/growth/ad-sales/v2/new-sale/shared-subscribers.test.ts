import { describe, expect, it } from "vitest";
import ru from "@/i18n/locales/ru/new-sale";
import en from "@/i18n/locales/en/new-sale";
import { subscribers } from "./shared";

// Real catalog strings with the same {count} interpolation the app uses.
const translate = (catalog: Record<string, string>, locale: string) => ({
  locale,
  t: (key: string, vars: Record<string, string | number>) =>
    catalog[key].replace("{count}", String(vars.count)),
});

describe("subscribers label", () => {
  it("uses the Russian singular, few and many forms", () => {
    const i18n = translate(ru, "ru");
    expect(subscribers(i18n as never, 1)).toBe("1 подписчик");
    expect(subscribers(i18n as never, 4)).toBe("4 подписчика");
    expect(subscribers(i18n as never, 5)).toBe("5 подписчиков");
    expect(subscribers(i18n as never, 21)).toBe("21 подписчик");
  });

  it("uses the English singular and plural forms", () => {
    const i18n = translate(en, "en");
    expect(subscribers(i18n as never, 1)).toBe("1 subscriber");
    expect(subscribers(i18n as never, 4)).toBe("4 subscribers");
  });
});
