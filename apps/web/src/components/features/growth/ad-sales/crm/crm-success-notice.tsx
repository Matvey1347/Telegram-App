import { CircleCheck, X } from "lucide-react";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmSuccessNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  const t = useCrmSalesCopy();
  return (
    <div className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-lg border border-emerald-700/70 bg-emerald-950 py-0.5 pl-2.5 pr-0.5 text-xs font-medium text-emerald-100 shadow-md">
      <CircleCheck size={14} className="shrink-0" aria-hidden />
      <span role="status" className="min-w-0">{message}</span>
      <button type="button" aria-label={t("crmThread.dismissNotice")} onClick={onDismiss}
        className="grid size-8 shrink-0 place-items-center rounded-md text-emerald-200 hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300">
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}
