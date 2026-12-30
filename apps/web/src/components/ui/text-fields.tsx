"use client";

import { type PropsWithChildren, forwardRef, useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { uiCopy } from "@/lib/ui-i18n";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { FieldLabelScope, FramedControl, useFieldAria, useFrameLabel, type FrameLabelProps } from "./field-frame";

export const Input = forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & FrameLabelProps & {
    passwordToggleLabels?: { show: string; hide: string };
  }
>(function Input({ className, type, passwordToggleLabels, frameLabel, ...props }, ref) {
  const ui = uiCopy(useOptionalI18n()?.locale);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const isPassword = type === "password";
  const label = useFrameLabel(frameLabel, props["aria-label"] ?? props.placeholder);
  const aria = useFieldAria(props);
  const field = (className?: string) => (
    <input
      {...props}
      {...aria}
      ref={ref}
      type={isPassword && passwordVisible ? "text" : type}
      data-field
      className={`min-h-9 w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none ring-blue-500 focus:ring ${isPassword ? "pr-11" : ""} ${className ?? ""}`}
    />
  );

  const input = <FramedControl label={label} placeholder={props.placeholder} className={className}>{field}</FramedControl>;
  if (!isPassword) return input;
  return (
    <span className="relative block">
      {input}
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setPasswordVisible((visible) => !visible)}
        className="absolute right-1 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-neutral-400 transition hover:bg-neutral-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:pointer-events-none disabled:opacity-50"
        aria-label={
          passwordVisible
            ? (passwordToggleLabels?.hide ?? ui.hidePassword)
            : (passwordToggleLabels?.show ?? ui.showPassword)
        }
        aria-pressed={passwordVisible}
      >
        {passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
  );
});

export function Textarea({ frameLabel, className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & FrameLabelProps) {
  const label = useFrameLabel(frameLabel, props["aria-label"] ?? props.placeholder);
  const aria = useFieldAria(props);
  return (
    <FramedControl label={label} placeholder={props.placeholder} className={className}>
      {(className) => <textarea
        {...props}
        {...aria}
        className={`w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none ring-blue-500 focus:ring ${className}`}
      />}
    </FramedControl>
  );
}

/** In the new design the label stands in the line of the border of a single control; above a group it stays a title. */
export function FormField({
  label,
  required,
  error,
  as: Root = "div",
  className = "",
  children,
}: PropsWithChildren<{
  label: React.ReactNode;
  required?: boolean;
  error?: string;
  /** "label" names a text field and moves the focus into it. */
  as?: "div" | "label";
  className?: string;
}>) {
  const errorId = useId();
  return (
    <Root className={`nx-form-field block text-sm ${className}`}>
      <span className="nx-form-label mb-1 block text-neutral-300">
        {label}
        {required ? <span className="ml-1 text-red-400">*</span> : null}
      </span>
      <FieldLabelScope name={typeof label === "string" ? label : undefined} required={required} errorId={error ? errorId : undefined}>{children}</FieldLabelScope>
      {error ? <p id={errorId} className="mt-1 text-xs text-red-400">{error}</p> : null}
    </Root>
  );
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-2 text-sm text-red-400">{message}</p>;
}
