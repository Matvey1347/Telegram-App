"use client";

import { Button } from "@/components/ui/primitives";

/** Footer of a finance form window: outside the scrolling body, so the loader never covers it. */
export function ModalActions({ formId, onClose, saving }: { formId: string; onClose: () => void; saving: boolean }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      <Button type="submit" form={formId} loading={saving}>Save</Button>
    </div>
  );
}
