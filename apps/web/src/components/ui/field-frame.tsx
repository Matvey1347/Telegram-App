"use client";

import { createContext, useContext, type AriaAttributes, type PropsWithChildren } from "react";
import { useAppearance } from "@/providers/appearance-provider";

const FieldHasLabel = createContext(false);
/** What the field around a control says about it to assistive technology. */
type FieldScope = { name?: string; required?: boolean; errorId?: string };
const FieldAround = createContext<FieldScope>({});

/** Everything inside already has a visible label; a window opened from the field starts anew with `labelled={false}`. */
export function FieldLabelScope({ labelled = true, name, required, errorId, children }: PropsWithChildren<FieldScope & { labelled?: boolean }>) {
  return <FieldHasLabel.Provider value={labelled}><FieldAround.Provider value={labelled ? { name, required, errorId } : {}}>{children}</FieldAround.Provider></FieldHasLabel.Provider>;
}

/** The field around a select or a date: its name goes before the chosen value, its error is the description. */
export function useFieldScope() { return useContext(FieldAround); }

/** A text control is read with the name, the necessity and the error of the field around it; its own attributes win. */
export function useFieldAria(own: AriaAttributes): AriaAttributes {
  const { name, required, errorId } = useFieldScope();
  return {
    "aria-label": own["aria-label"] ?? (own["aria-labelledby"] ? undefined : name),
    "aria-required": own["aria-required"] ?? (required || undefined),
    "aria-invalid": own["aria-invalid"] ?? (errorId ? true : undefined),
    "aria-describedby": describedBy(own["aria-describedby"], errorId),
  };
}

export function describedBy(...ids: (string | undefined)[]) {
  return ids.filter(Boolean).join(" ") || undefined;
}

export type FrameLabelProps = {
  /** The label in the border when it differs from the accessible name; `false` for a field that is no form field, as a message line. */
  frameLabel?: string | false;
};

/** In the new design a field with no label around it shows its own name in the border. */
export function useFrameLabel(frameLabel: string | false | undefined, name: string | undefined) {
  const labelled = useContext(FieldHasLabel);
  const v2 = useAppearance().appearance.design === "v2";
  return v2 && !labelled && frameLabel !== false ? frameLabel || name || undefined : undefined;
}

/** A select that has only the label in the border is read as that label with the chosen value. */
export function framedName(name: string | undefined, label: string | undefined, value: string) {
  return name ?? (label && `${label}: ${value}`);
}

/** Stands right before the control and takes no place, so the row around the field does not move. */
export function FrameLabel({ label, placeholder }: { label?: string; placeholder?: string }) {
  if (!label) return null;
  return <span aria-hidden="true" className="nx-frame-label" data-repeats={label === placeholder || undefined}><span>{label}</span></span>;
}

const LAYOUT_CLASS = /^(?:[^:\s]+:)*!?-?(?:m[trblxyse]?-|(?:min-|max-)?w-|flex-|grow|shrink|basis-|order-|col-|row-|self-|justify-self-|place-self-)/u;

/** A bare control gets a box for its label; the box takes over the size and place the control had in its row. */
export function FramedControl({ label, placeholder, className = "", children }: {
  label?: string;
  placeholder?: string;
  className?: string;
  children: (className: string) => React.ReactNode;
}) {
  if (!label) return children(className);
  const classes = className.split(/\s+/u).filter(Boolean);
  const layout = classes.filter((name) => LAYOUT_CLASS.test(name));
  return (
    <span className={`block w-full min-w-0 ${layout.join(" ")}`}>
      <FrameLabel label={label} placeholder={placeholder} />
      {children(classes.filter((name) => !LAYOUT_CLASS.test(name)).join(" "))}
    </span>
  );
}
