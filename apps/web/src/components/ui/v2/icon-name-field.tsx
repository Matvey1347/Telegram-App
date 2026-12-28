"use client";

import type { ComponentProps } from "react";
import { IconPicker } from "@/components/icons/icon-picker";
import { Input } from "../text-fields";
import { StepField } from "./step-parts";

export function IconNameField({ label, picker, input, error }: {
  label: string;
  picker: ComponentProps<typeof IconPicker>;
  input: ComponentProps<typeof Input>;
  error?: string;
}) {
  return <div className="nx-icon-name-field">
    <IconPicker {...picker} compact iconOnly />
    <StepField label={label} required={input.required} error={error}>
      <Input {...input} />
    </StepField>
  </div>;
}
