"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export function CrossPromotionPublishConfirmation({
  open,
  isDraft,
  saving,
  onClose,
  onConfirm,
}: {
  open: boolean;
  isDraft: boolean;
  saving: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const tx = useUiText();
  const actionLabel = isDraft ? tx("Publish now") : tx("Delete and publish now");
  const pendingLabel = isDraft ? tx("Publishing…") : tx("Replacing…");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isDraft ? tx("Publish draft now?") : tx("Replace published posts now?")}
      size="sm"
      loading={saving}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button
            variant="danger"
            loading={saving}
            onClick={onConfirm}
          >
            {saving ? pendingLabel : actionLabel}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-neutral-300">
        {isDraft
          ? tx("No live publication was found. Publish this draft to every selected channel now?")
          : tx("This deletes the current Telegram post in every linked channel and immediately publishes the new version. This cannot be undone.")}
      </p>
    </Modal>
  );
}
