"use client";

import { StepHint } from "@/components/ui/v2/step-parts";
import { useI18n } from "@/providers/i18n-provider";

export function BotConnectionHint({ username }: { username: string | null }) {
  const { t } = useI18n();
  const link = username && `https://t.me/${encodeURIComponent(username)}`;
  return <div className="pt-3"><StepHint>{t("postChoice.botNotConnected")}</StepHint>
    {link && <a href={`${link}?start=connect`} target="_blank" rel="noreferrer" className="nx-btn mt-2 w-full" data-variant="secondary">{t("postChoice.connectBot")}</a>}
  </div>;
}
