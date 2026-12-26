"use client";

import { Button } from "@/components/ui/primitives";

/** Footer of a finance form window: outside the scrolling body, so the loader never covers it. */
export function ModalActions({ formId, onClose, saving, cancelLabel = "Cancel", saveLabel = "Save" }: { formId: string; onClose: () => void; saving: boolean; cancelLabel?: string; saveLabel?: string }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>{cancelLabel}</Button>
      <Button type="submit" form={formId} loading={saving}>{saveLabel}</Button>
    </div>
  );
}
