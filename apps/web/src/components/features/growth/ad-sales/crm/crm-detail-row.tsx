import { useId, type ReactNode } from "react";
import { useCrmSalesCopy } from "./crm-sales-copy";

/** The value and its button; `children` is the choice that opens under them. */
export function CrmDetailRow({ label, value, open, onToggle, children }: { label: string; value: ReactNode; open?: boolean; onToggle?: () => void; children?: ReactNode }) {
  const t = useCrmSalesCopy();
  const id = useId();
  return <section aria-labelledby={id} className="py-2">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h3 id={id} className="text-xs text-neutral-500">{label}</h3>
        <div className="mt-0.5 min-w-0 text-neutral-200">{value}</div>
      </div>
      {onToggle && <button type="button" aria-label={`${t(open ? "crmDetails.done" : "crmDetails.edit")}: ${label}`} aria-expanded={Boolean(open)} onClick={onToggle}
        className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-blue-300 hover:bg-neutral-800 lg:min-h-8">{t(open ? "crmDetails.done" : "crmDetails.edit")}</button>}
    </div>
    {open && children ? <div className="mt-2">{children}</div> : null}
  </section>;
}
