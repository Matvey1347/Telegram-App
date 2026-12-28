"use client";

import { Button } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

/** Footer of a finance form window: outside the scrolling body, so the loader never covers it. */
export function ModalActions({ formId, onClose, saving, disabled = false }: { formId: string; onClose: () => void; saving: boolean; disabled?: boolean }) {
  const tx = useUiText();
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>{tx("Cancel")}</Button>
      <Button type="submit" form={formId} loading={saving} disabled={disabled}>{tx("Save")}</Button>
    </div>
  );
}
