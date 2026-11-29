"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button, Modal } from "@/components/ui/primitives";
import { CrmCompactEditor } from "./crm-compact-editor";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmExpandedMessageEditor({ open, value, onChange, disabled, onClose }: {
  open: boolean;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onClose: () => void;
}) {
  const t = useCrmSalesCopy();
  return <Modal open={open} onClose={onClose} title={t("crmThread.editMessage")} size="xl">
    {open && <CrmCompactEditor expanded focusOnMount value={value} onChange={onChange} disabled={disabled} />}
    <div className="mt-3 flex items-center justify-between gap-3">
      <span className="text-xs text-neutral-400">{value.length} / 4096</span>
      <Button type="button" onClick={onClose}>{t("crmThread.doneEditing")}</Button>
    </div>
  </Modal>;
}

export type CrmInlineEdit = {
  messageId: string;
  initialText: string;
  preview: string;
  pending: boolean;
  onCancel: () => void;
  onSave: (text: string) => Promise<boolean>;
};

export function CrmInlineMessageEditor({ edit, disabled }: { edit: CrmInlineEdit; disabled?: boolean }) {
  const t = useCrmSalesCopy();
  const [value, setValue] = useState(edit.initialText);
  const [expanded, setExpanded] = useState(false);
  const canSave = !disabled && !edit.pending && !!value.trim() && value.length <= 4096 && value !== edit.initialText;
  const save = () => { if (canSave) void edit.onSave(value); };
  return <div onKeyDown={(event) => {
    if (event.key !== "Escape" || event.defaultPrevented || expanded || edit.pending) return;
    event.preventDefault();
    edit.onCancel();
  }}>
    <div className="mb-2 flex items-center gap-2 border-l-2 border-blue-400 pl-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-blue-300">{t("crmThread.editMessage")}</p>
        <p className="truncate text-xs text-neutral-300">{edit.preview}</p>
      </div>
      <button type="button" className="grid size-9 shrink-0 place-items-center rounded-lg text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
        aria-label={t("crmThread.cancelEdit")} disabled={edit.pending} onClick={edit.onCancel}><X size={17} aria-hidden /></button>
    </div>
    <CrmCompactEditor focusOnMount value={value} onChange={setValue} disabled={disabled || edit.pending}
      onExpand={() => setExpanded(true)} onSubmit={save}
      trailing={<button type="button" className="order-3 grid size-10 shrink-0 place-items-center rounded-full bg-sky-500 text-white hover:bg-sky-400 disabled:opacity-40"
        aria-label={t("crmThread.saveEdit")} disabled={!canSave} onClick={save}><Check size={19} aria-hidden /></button>} />
    {edit.pending && <p role="status" className="mt-2 text-xs text-amber-300">{t("crmThread.actionPending")}</p>}
    {value.length > 4096 && <p role="alert" className="mt-2 text-xs text-rose-300">{value.length} / 4096</p>}
    <CrmExpandedMessageEditor open={expanded} value={value} onChange={setValue}
      disabled={disabled || edit.pending} onClose={() => setExpanded(false)} />
  </div>;
}
