import type { LeadCandidateView } from "@telegram-system/shared";
import { useUiText } from "@/i18n/ui-text";

const TONE = {
  INTERNAL: { label: "Internal", className: "bg-violet-950 text-violet-300" },
  EXTERNAL: { label: "External", className: "bg-emerald-950 text-emerald-300" },
};

/** Whose advertising it is and what it is for, when the client search has found it. */
export function LeadAudience({ candidate }: { candidate: Pick<LeadCandidateView, "audience" | "productName"> }) {
  const tx = useUiText();
  const side = candidate.audience ? TONE[candidate.audience] : null;
  if (!side && !candidate.productName) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-neutral-300">
      {side ? <span className={`rounded-full px-2 py-0.5 font-medium ${side.className}`}>{tx(side.label)}</span> : null}
      {candidate.productName ? <span className="break-words">{tx("Advertises: {product}", { product: candidate.productName })}</span> : null}
    </span>
  );
}
