import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState, type SetStateAction } from "react";
import { useAppPathname } from "@/hooks/use-app-pathname";

/** The deal open on the sales page. A link with `?saleId=` opens it also while the page is already on the screen. */
export function useSelectedSale() {
  const router = useRouter(), pathname = useAppPathname(), params = useSearchParams().toString();
  const requested = new URLSearchParams(params).get("saleId")?.trim() || null;
  const [selected, setSelected] = useState(requested), [seen, setSeen] = useState(requested);
  if (requested !== seen) {
    setSeen(requested);
    if (requested) setSelected(requested);
  }
  const select = useCallback((next: SetStateAction<string | null>) => {
    setSelected(next);
    // A used link leaves the address: otherwise the same link would open nothing the next time.
    const rest = new URLSearchParams(params);
    if (!rest.has("saleId")) return;
    rest.delete("saleId");
    router.replace(rest.size ? `${pathname}?${rest}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  return [selected, select] as const;
}
