import type agentsEn from "@/i18n/locales/en/agents";
import en from "@/i18n/locales/en/agents";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Key = keyof typeof agentsEn extends `agents.${infer K}` ? K : never;

export function useAgentsText() {
  const i18n = useOptionalI18n();
  return {
    locale: i18n?.locale,
    t: (key: Key): string =>
      i18n ? i18n.t(`agents.${key}`) : en[`agents.${key}`],
  };
}
export type AgentsText = ReturnType<typeof useAgentsText>["t"];
