"use client";

import { CustomSelect, FormField } from "@/components/ui/primitives";
import { IntegerInput } from "@/components/ui/integer-input";
import { useUiText } from "@/i18n/ui-text";

export type AiPostingMode = "TEST" | "REVIEW" | "AUTOPILOT";

export function AiPostingModeFields({
  mode,
  draftExpirationDays,
  onModeChange,
  onDraftExpirationChange,
}: {
  mode: AiPostingMode;
  draftExpirationDays: number;
  onModeChange: (mode: AiPostingMode) => void;
  onDraftExpirationChange: (days: number) => void;
}) {
  const tx = useUiText();
  return (
    <>
      <FormField label={tx("Mode")}>
        <CustomSelect
          value={mode}
          onChange={(value) => onModeChange(value as AiPostingMode)}
          options={[
            { value: "TEST", label: tx("Test: drafts only") },
            { value: "REVIEW", label: tx("Review before publishing") },
            { value: "AUTOPILOT", label: tx("Autopilot") },
          ]}
        />
      </FormField>
      <FormField label={tx("Draft lifetime, days")}>
        <IntegerInput
          min={1}
          max={365}
          value={draftExpirationDays}
          onChange={(event) => onDraftExpirationChange(Number(event.target.value))}
        />
      </FormField>
    </>
  );
}
