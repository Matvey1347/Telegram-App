"use client";

import { forwardRef } from "react";
import { Input } from "./primitives";

/** A whole-number field (limits, counts): digits only, numeric keypad, no native spinner. */
export const IntegerInput = forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "inputMode" | "step">
>(function IntegerInput({ onChange, ...props }, ref) {
  return (
    <Input
      ref={ref}
      {...props}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      onChange={(event) => {
        const digits = event.target.value.replace(/\D+/gu, "");
        if (digits !== event.target.value) event.target.value = digits;
        onChange?.(event);
      }}
    />
  );
});
