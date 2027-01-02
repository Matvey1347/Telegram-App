"use client";

import { useSearchParams } from "next/navigation";
import { Sparkles } from "lucide-react";
import { withNewDesign } from "@/lib/new-design-url";
import { useI18n } from "@/providers/i18n-provider";

/**
 * The page being read, in the new design. It is only a look: the saved choice stays.
 * The server decides the design of these addresses, so it is a real navigation, not `Link`.
 */
export function DesignViewLink({ pathname, className }: { pathname: string; className: string }) {
  const { t } = useI18n();
  const query = new URLSearchParams(useSearchParams());
  // The mark of an app launch, which would end the visit at once.
  query.delete("source");
  const page = `${pathname}${query.size ? `?${query}` : ""}`;
  const label = t("navigation.newDesign");
  return (
    <a href={withNewDesign(page)} className={className} title={label}>
      <Sparkles size={18} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
      <span data-sidebar-expanded-only>{label}</span>
    </a>
  );
}
