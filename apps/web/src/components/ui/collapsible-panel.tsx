"use client";
import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Collapsed-by-default panel; children stay mounted so drafts survive toggling. */
export function CollapsiblePanel({
  title,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="rounded-lg border border-neutral-800">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-neutral-200 hover:bg-neutral-900"
      >
        <span>{title}</span>
        {badge ? (
          <span
            aria-label={String(badge)}
            className="rounded-full bg-blue-600 px-2 text-xs leading-5 text-white"
          >
            {badge}
          </span>
        ) : null}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`ml-auto shrink-0 transition ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div id={id} hidden={!open} className="space-y-2 border-t border-neutral-800 p-3">
        {children}
      </div>
    </section>
  );
}
