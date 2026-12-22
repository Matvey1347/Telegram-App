"use client";

import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from "@telegram-system/shared";
import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Button, Card } from "@/components/ui/primitives";
import { IntegerInput } from "@/components/ui/integer-input";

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
  return (
    <>
      <Card className="@container flex flex-wrap items-center justify-between gap-3 bg-neutral-900/60">
        <div>
          <h2 id="ai-posting-test-title" className="text-lg font-semibold">
            Тестирование AI Posting
          </h2>
        </div>
        <div className="flex w-full flex-nowrap items-end gap-2">
          <label className="w-16 min-w-0 shrink-0 text-xs text-neutral-400">
            Число постов
            <IntegerInput
              aria-label="Число публикаций"
              min={1}
              max={MAX_TELEGRAM_AI_POSTING_BATCH_SIZE}
              value={requestedCount}
              disabled={pending || busy}
              onChange={(event) => onCountChange(event.target.value)}
            />
          </label>
          <Button
            className="!px-3 shrink-0"
            onClick={onGenerate}
            disabled={pending || busy || !settingsReady}
          >
            {pending ? (
              <>
                <RotateCw size={16} className="animate-spin" /> Генерируем…
              </>
            ) : "Сгенерировать"}
          </Button>
          {historyAction && <div className="ml-auto shrink-0">{historyAction}</div>}
        </div>
      </Card>
      {!settingsReady && (
        <p className="text-sm text-amber-300">
          Сначала сохраните текущие настройки AI Posting.
        </p>
      )}
    </>
  );
}
