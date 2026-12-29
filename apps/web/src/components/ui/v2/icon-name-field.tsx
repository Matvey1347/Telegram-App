"use client";

import type { ComponentProps, ReactNode } from "react";
import { IconPicker } from "@/components/icons/icon-picker";
import { useAppearance } from "@/providers/appearance-provider";
import { Input } from "../text-fields";
import { StepField } from "./step-parts";

/** The emoji button and the name in one row. `classic` lays out the same two controls in the classic design. */
export function IconNameField({ label, picker, input, error, classic }: {
  label: string;
  picker: ComponentProps<typeof IconPicker>;
  input: ComponentProps<typeof Input>;
  error?: string;
  classic?: (picker: ReactNode, input: ReactNode) => ReactNode;
}) {
  const v2 = useAppearance().appearance.design === "v2";
  if (classic && !v2) return classic(<IconPicker {...picker} />, <Input {...input} />);
  return <div className="nx-icon-name-field">
    <IconPicker {...picker} className="" iconClassName="" compact iconOnly />
    <StepField label={label} required={input.required} error={error}>
      <Input {...input} className="" placeholder={input.placeholder === label ? undefined : input.placeholder} />
    </StepField>
  </div>;
}
