"use client";

import { useSearchParams } from "next/navigation";
import { History, Sparkles } from "lucide-react";
import type { AppDesign } from "@/lib/appearance";
import { withNewDesign } from "@/lib/new-design-url";
import { useI18n } from "@/providers/i18n-provider";

/**
 * The page being read, in the other design. It is only a look: the saved choice stays.
 * The server decides the design of these addresses, so it is a real navigation, not `Link`.
 */
export function DesignViewLink({ design, pathname, className }: { design: AppDesign; pathname: string; className: string }) {
  const { t } = useI18n();
  const query = new URLSearchParams(useSearchParams());
  // The mark of an app launch, which would end the visit at once.
  query.delete("source");
  const page = `${pathname}${query.size ? `?${query}` : ""}`;
  const label = t(design === "v2" ? "navigation.newDesign" : "navigation.oldDesign");
  const Icon = design === "v2" ? Sparkles : History;
  return (
    <a href={design === "v2" ? withNewDesign(page) : `/old${page.replace(/^\/(?=\?|$)/, "")}`} className={className} title={label}>
      <Icon size={design === "v2" ? 18 : 20} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
      <span data-sidebar-expanded-only>{label}</span>
    </a>
  );
}
