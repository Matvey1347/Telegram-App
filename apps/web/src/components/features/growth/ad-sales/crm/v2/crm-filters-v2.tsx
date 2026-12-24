"use client";

import { Ellipsis, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/v2/modal";

export type CrmActiveFilter = { key: string; label: string; clear: () => void };

/** v2: filters live behind "⋯"; whatever is switched on stays visible with a cross. */
export function CrmFiltersV2({ label, closeLabel = "Готово", summary, active, children }: {
  label: string;
  closeLabel?: string;
  summary?: ReactNode;
  active: CrmActiveFilter[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <div className="flex items-center justify-end gap-2">
      {summary && <div className="mr-auto min-w-0 text-sm text-neutral-500">{summary}</div>}
      <button type="button" className="nx-btn nx-more shrink-0" data-variant="secondary" aria-label={label} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Ellipsis size={20} aria-hidden />
      </button>
    </div>
    {active.length > 0 && <div className="nx-chips">
      {active.map((filter) => <button key={filter.key} type="button" aria-label={`Убрать фильтр: ${filter.label}`} onClick={filter.clear}>
        {filter.label}<X size={16} aria-hidden />
      </button>)}
    </div>}
    <Modal open={open} onClose={() => setOpen(false)} title={label} closeLabel={closeLabel}>
      <div className="flex flex-col gap-3 pt-1">{children}</div>
    </Modal>
  </>;
}
