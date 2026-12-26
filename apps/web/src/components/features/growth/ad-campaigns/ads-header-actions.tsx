import type { ReactNode } from "react";

export function AdsHeaderActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 [&>button]:w-full sm:justify-end sm:[&>button]:w-auto">
      {children}
    </div>
  );
}
