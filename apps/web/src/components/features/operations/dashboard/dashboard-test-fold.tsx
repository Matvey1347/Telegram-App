import type { ReactNode } from "react";

/** Details of a test, closed until clicked: the card itself keeps only the main figures. */
export function TestFold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-neutral-800">
      <summary className="min-h-10 cursor-pointer px-3 py-2 text-sm text-neutral-300">
        {title}
      </summary>
      <div className="space-y-3 px-3 pb-3">{children}</div>
    </details>
  );
}
