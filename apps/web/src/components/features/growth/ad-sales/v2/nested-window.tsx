import type { ReactNode } from "react";

/** A small window over the deal: it borrows the deal's centred head, and keeps its own margins. */
export function NestedWindow({ children }: { children: ReactNode }) {
  return <div className="md:[&_:is(.nx-body,.nx-footer)]:!-mx-6 md:[&_:is(.nx-body,.nx-footer)]:!px-6">{children}</div>;
}
