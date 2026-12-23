"use client";
import { useState } from "react";
import {
  Button,
  Card,
  DateRangeInput,
  FormField,
} from "@/components/ui/primitives";
import { useAiText } from "./ai-copy";

export type AiPeriod = { from: string; to: string };

const DAY_MS = 86_400_000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** Usage days are UTC days on the server. */
export function currentAiMonth(now = new Date()): AiPeriod {
  const to = isoDay(now);
  return { from: `${to.slice(0, 7)}-01`, to };
}

export function AiPeriodFilter({
  value,
  onApply,
}: {
  value: AiPeriod;
  onApply: (next: AiPeriod) => void;
}) {
  const t = useAiText();
  const [draft, setDraft] = useState(value);
  const now = new Date();
  // The server keeps 90 UTC days, today included.
  const tooOld =
    !!draft.from && draft.from < isoDay(new Date(now.getTime() - 89 * DAY_MS));
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(draft);
        }}
      >
        <div className="w-full sm:w-72">
          <FormField label={t("Period")}>
            <DateRangeInput
              from={draft.from}
              to={draft.to}
              max={isoDay(now)}
              onChange={setDraft}
            />
          </FormField>
        </div>
        <Button
          type="submit"
          className="w-full sm:w-auto"
          disabled={!draft.from || !draft.to || tooOld}
        >
          {t("Apply")}
        </Button>
        {tooOld ? (
          <p role="alert" className="w-full text-sm text-amber-200">
            {t("History is kept for 90 days.")}
          </p>
        ) : null}
      </form>
    </Card>
  );
}
