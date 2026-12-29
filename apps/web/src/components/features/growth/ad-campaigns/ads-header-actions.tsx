"use client";

import type { ReactNode } from "react";
import { LinkedCreativeViewer } from "@/components/features/workspace/creatives/linked-creative-viewer";

export function AdsHeaderActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 [&>button]:w-full sm:justify-end sm:[&>button]:w-auto">
      <LinkedCreativeViewer />
      {children}
    </div>
  );
}
