"use client";

import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from "@telegram-system/shared";
import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Button, Card } from "@/components/ui/primitives";
import { IntegerInput } from "@/components/ui/integer-input";
import { useAppearance } from "@/providers/appearance-provider";
import { useI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { StepField } from "@/components/ui/v2/step-parts";

export function AiPostingGenerationControls({
  requestedCount,
  pending,
  busy = false,
  settingsReady,
  onCountChange,
  onGenerate,
  historyAction,
}: {
  requestedCount: string;
  pending: boolean;
  busy?: boolean;
  settingsReady: boolean;
  onCountChange: (value: string) => void;
  onGenerate: () => void;
  historyAction?: ReactNode;
}) {
  const tx = useUiText();
  const { t } = useI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const countInput = <IntegerInput
    aria-label={t("telegram.posts.aiPosting.requestedCount")}
    min={1}
    max={MAX_TELEGRAM_AI_POSTING_BATCH_SIZE}
    value={requestedCount}
    disabled={pending || busy}
    onChange={(event) => onCountChange(event.target.value)}
  />;
  return (
    <>
      <Card className="@container flex flex-wrap items-center justify-between gap-3 bg-neutral-900/60">
        <div>
          <h2 id="ai-posting-test-title" className="text-lg font-semibold">
            {tx("AI Posting test")}
          </h2>
        </div>
        <div className={`flex w-full gap-2 ${v2 ? "flex-wrap items-center" : "flex-nowrap items-end"}`}>
          {v2 ? <div className="w-40 min-w-32 shrink"><StepField label={t("telegram.posts.aiPosting.requestedCount")}>{countInput}</StepField></div> :
            <label className="w-16 min-w-0 shrink-0 text-xs text-neutral-400">{tx("Number of posts")}{countInput}</label>}
          <Button
            className="!px-3 shrink-0"
            onClick={onGenerate}
            disabled={pending || busy || !settingsReady}
          >
            {pending ? (
              <>
                <RotateCw size={16} className="animate-spin" /> {" "}{tx("Generating…")}
              </>
            ) : tx("Generate")}
          </Button>
          {historyAction && <div className="ml-auto shrink-0">{historyAction}</div>}
        </div>
      </Card>
      {!settingsReady && (
        <p className="text-sm text-amber-300">
          {tx("Save the current AI Posting settings first.")}
        </p>
      )}
    </>
  );
}
