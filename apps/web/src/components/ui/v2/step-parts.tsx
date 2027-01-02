"use client";

import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";
import { cloneElement, createContext, isValidElement, useContext, useEffect, useId, useRef, type AriaAttributes, type ComponentProps, type ReactNode } from "react";
import { initials } from "@/lib/initials";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { SwitchTrack } from "@/components/ui/buttons";
import { FieldLabelScope } from "@/components/ui/field-frame";

/** The id of the message why this question is not answered yet; null until "Next" has refused the answer. */
export const StepRefusal = createContext<string | null>(null);
export const StepRefusalAttempt = createContext(0);

/** Bordered box whose label stands in the line of the border. `plain` is for controls that are buttons (Select, dates):
 *  they carry the label in their own `aria-label`. The border is a `fieldset`, so its gap needs no background colour.
 *  `invalid` says that the answer here is wrong; it is shown and linked to the message once the question refuses it. */
export function StepField({ label, hint, big, plain, invalid, required, error, children }:
  { label: string; hint?: ReactNode; big?: boolean; plain?: boolean; invalid?: boolean; required?: boolean; error?: string; children: ReactNode }) {
  const refusal = useContext(StepRefusal);
  const errorId = useId();
  const invalidMessage = error ? errorId : invalid && refusal;
  const Box = plain ? "div" : "label";
  return <div className="mb-2 min-w-0 pt-2">
    <div className="nx-box" data-big={big || undefined} data-invalid={invalidMessage ? true : undefined}>
      <Box className="nx-box-control"><span className="nx-box-label">{label}{required && <span aria-hidden="true"> *</span>}</span>
        <FieldLabelScope name={label} required={required}>{invalidMessage && isValidElement<AriaAttributes>(children)
          ? cloneElement(children, {
            "aria-invalid": true,
            "aria-describedby": [children.props["aria-describedby"], invalidMessage].filter(Boolean).join(" "),
          })
          : children}</FieldLabelScope></Box>
      <fieldset aria-hidden="true" className="nx-box-line"><legend data-label={required ? `${label} *` : label} /></fieldset>
    </div>
    {error && <p id={errorId} role="alert" className="mt-1 text-xs text-rose-400">{error}</p>}
    {hint && <StepHint>{hint}</StepHint>}
  </div>;
}

export function StepHint({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-[13px] text-neutral-500 wrap-anywhere">{children}</p>;
}

export function StepGroup({ title, hint, children }: { title?: string; hint?: ReactNode; children: ReactNode }) {
  return <section aria-label={title} className="mb-5">
    {title && <h4 className="mb-1.5 text-[17px] font-[640]">{title}</h4>}
    {children}{hint && <StepHint>{hint}</StepHint>}
  </section>;
}

/** Hidden settings; the controls stay mounted, so their defaults work before the first opening. A refused answer opens them. */
export function StepFold({ title, invalid, defaultOpen, children }: { title: ReactNode; invalid?: boolean; defaultOpen?: boolean; children: ReactNode }) {
  const foldRef = useRef<HTMLDetailsElement>(null), refused = Boolean(useContext(StepRefusal) && invalid);
  const attempt = useContext(StepRefusalAttempt);
  useEffect(() => { if (refused && foldRef.current) foldRef.current.open = true; }, [refused, attempt]);
  return <details ref={foldRef} className="nx-fold" open={defaultOpen}><summary><span className="min-w-0 wrap-anywhere">{title}</span><ChevronDown size={18} aria-hidden /></summary>
    <div className="pb-3">{children}</div>
  </details>;
}

export function StepAvatar({ name, url, channel, size = "md" }: { name: string; url?: string | null; channel?: boolean; size?: "sm" | "md" }) {
  let hue = 0;
  for (const char of name) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return <span className={`shrink-0 ${size === "md" ? "[&>div]:size-10" : ""}`}>
    <TelegramEntityAvatar imageUrl={url} size={size} kind={channel ? "channel" : "person"} alt=""
    fallback={<span className="grid size-full place-items-center text-sm font-[660]"
      style={channel ? { background: `hsl(${hue} 45% 32%)`, color: "#fff" } : { background: `hsl(${hue} 60% 88%)`, color: `hsl(${hue} 60% 28%)` }}>
      {initials(name)}</span>} /></span>;
}

const tones = { green: "bg-blue-950 text-blue-300", sky: "bg-sky-950 text-sky-300", plain: "bg-neutral-800 text-neutral-300" };
export function StepIcon({ Icon, tone = "plain" }: { Icon: LucideIcon; tone?: keyof typeof tones }) {
  return <span className={`grid size-10 shrink-0 place-items-center rounded-full ${tones[tone]}`}><Icon size={18} aria-hidden /></span>;
}

/** One line of a list: opens something (arrow), or is one of several answers (`mark`). */
export function StepRow({ avatar, title, caption, mark, checked, ...props }: Omit<ComponentProps<"button">, "title"> &
  { avatar: ReactNode; title: ReactNode; caption?: ReactNode; mark?: "radio" | "checkbox"; checked?: boolean }) {
  return <button type="button" {...props} role={mark} aria-checked={mark ? !!checked : undefined}
    className="nx-line flex min-h-16 w-full items-center gap-3 border-b border-neutral-800 py-2.5 text-left last:border-0">
    {avatar}
    <span className="min-w-0 flex-1 wrap-anywhere">
      <span className={`block text-[15px] font-[600] ${mark && checked ? "text-blue-300" : ""}`}>{title}</span>
      {caption && <span className="block text-[13px] text-neutral-500">{caption}</span>}
    </span>
    {mark ? <span aria-hidden className="nx-mark" data-mark={mark} data-on={checked || undefined} />
      : <ChevronRight size={16} aria-hidden className="shrink-0 text-neutral-500" />}
  </button>;
}

export function StepChoice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; onChange: (value: T) => void;
  options: readonly { value: T; title: string; caption?: string; Icon: LucideIcon; tone?: keyof typeof tones }[];
}) {
  return <div role="radiogroup" aria-label={label}>
    {options.map(option => <StepRow key={option.value} mark="radio" checked={option.value === value} title={option.title} caption={option.caption}
      avatar={<StepIcon Icon={option.Icon} tone={option.tone} />} onClick={() => onChange(option.value)} />)}
  </div>;
}

export function StepSwitch({ label, caption, Icon, checked, onChange }:
  { label: string; caption?: string; Icon?: LucideIcon; checked: boolean; onChange: (checked: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
    className="nx-line flex min-h-13 w-full items-center gap-3 border-b border-neutral-800 py-2 text-left text-[15px] last:border-0">
    {Icon && <StepIcon Icon={Icon} tone={checked ? "green" : "plain"} />}
    <span className="min-w-0 flex-1">{label}{caption && <span className="block text-[13px] text-neutral-500">{caption}</span>}</span>
    <SwitchTrack checked={checked} />
  </button>;
}

export function Chip({ on, partial, className = "", ...props }: ComponentProps<"button"> & { on?: boolean; partial?: boolean }) {
  return <button type="button" {...props} aria-pressed={!!on} data-partial={partial && !on || undefined} className={className} />;
}
