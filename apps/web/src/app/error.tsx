"use client";

import { ErrorState } from "@/components/ui/feedback-states";

export default function AppError({ reset }: { reset: () => void }) {
  return (
    <div className="grid min-h-[50dvh] place-items-center">
      <ErrorState onRetry={reset} />
    </div>
  );
}
