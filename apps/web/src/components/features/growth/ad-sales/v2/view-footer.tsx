import type { ReactNode } from "react";
import { Button } from "@/components/ui/v2/primitives";

/** The main button of a screen inside the deal window, kept at its lower edge with the reason it failed. */
export function ViewFooter({ error, loading, disabled, onClick, children }: {
  error?: string; loading?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode;
}) {
  return <div className="sticky -bottom-4 -mx-4 border-t border-neutral-800 bg-[var(--surface)] px-4 py-3 md:-mx-[26px] md:px-[26px]">
    {error && <p role="alert" className="mb-2 text-sm text-rose-300">{error}</p>}
    <Button className="w-full" loading={loading} disabled={disabled} onClick={onClick}>{children}</Button>
  </div>;
}
