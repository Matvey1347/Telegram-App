"use client";

import { useState } from "react";
import { Input } from "./primitives";

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "value" | "onChange" | "min" | "max"> & {
  value: number;
  min: number;
  max: number;
  onValueChange: (value: number) => void;
};

/** A fractional number field (percent positions): decimal keypad, no native spinner, clamped to the range. */
export function DecimalInput({ value, min, max, onValueChange, onBlur, ...props }: Props) {
  // Keeps the typed text ("12.") until it differs from the outside value.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null && (draft === "" || draft === "." || Number(draft) === value) ? draft : String(value);
  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      value={shown}
      onChange={(event) => {
        const text = event.target.value.replace(",", ".");
        if (!/^\d*\.?\d*$/u.test(text)) return;
        const parsed = Number(text);
        // "" and "." are still being typed (".5"): nothing to report yet.
        if (text === "" || text === ".") return setDraft(text);
        const next = Math.max(min, Math.min(max, parsed));
        setDraft(next === parsed ? text : String(next));
        onValueChange(next);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
