"use client";

import AppError from "./error";

/** Next replaces the root layout too, so this boundary must supply the document. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang="ru"><body><AppError error={error} reset={reset} /></body></html>;
}
