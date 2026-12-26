import { describe, expect, it } from "vitest";
import { groshlyAssistantCopy } from "@consumer-finance/web/components/i18n/assistant";

describe("Groshly AI plan names", () => {
  it.each(["en", "uk", "ru"] as const)("uses Plus for voice and AI in %s", (locale) => {
    const copy = groshlyAssistantCopy(locale);
    for (const text of [copy.limitUpgradeTitle, copy.limitUpgradeDescription, copy.limitUpgradeCta, copy.voiceRequiresPro]) {
      expect(text).toMatch(/plus/i);
      expect(text).not.toMatch(/\b(pro|ultra)\b/i);
    }
  });
});
