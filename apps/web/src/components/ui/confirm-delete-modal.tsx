"use client";

import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Modal } from "./modal";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Button } from "./buttons";

export function ConfirmDeleteModal({
  open,
  onClose,
  onConfirm,
  entityName,
  label,
  description,
  autoCloseOnConfirm = true,
  pending = false,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
  entityName: string;
  label?: string;
  description?: string;
  autoCloseOnConfirm?: boolean;
  pending?: boolean;
  error?: string;
}) {
  if (!open) return null;
  return (
    <ConfirmDeleteModalContent
      onClose={onClose}
      onConfirm={onConfirm}
      entityName={entityName}
      label={label}
      description={description}
      autoCloseOnConfirm={autoCloseOnConfirm}
      pending={pending}
      error={error}
    />
  );
}

function ConfirmDeleteModalContent({
  onClose,
  onConfirm,
  entityName,
  label,
  description,
  autoCloseOnConfirm,
  pending,
  error,
}: {
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
  entityName: string;
  label?: string;
  description?: string;
  autoCloseOnConfirm: boolean;
  pending: boolean;
  error?: string;
}) {
  const t = useOptionalI18n()?.t;
  const resolvedLabel =
    label ?? t?.("common.confirmDeletion") ?? "Confirm deletion";
  // Default flow: the modal owns the wait. The body shows the loader, success
  // closes it, a failure leaves it open (the API layer announces the error).
  const [running, setRunning] = useState(false);
  const inFlight = useRef(false);
  const busy = pending || running;
  const confirm = () => {
    if (!autoCloseOnConfirm) {
      void Promise.resolve(onConfirm()).catch(() => undefined);
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setRunning(true);
    void (async () => {
      try {
        await onConfirm();
        onClose();
      } catch {
        // The modal stays open so the action can be retried.
      } finally {
        inFlight.current = false;
        setRunning(false);
      }
    })();
  };
  return (
    <Modal
      open
      loading={busy}
      onClose={() => { if (!busy) onClose(); }}
      title={t?.("common.confirmDeletion") ?? "Confirm deletion"}
      titleIcon={<Trash2 size={18} aria-hidden="true" />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t?.("common.cancel") ?? "Cancel"}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            aria-busy={busy}
            onClick={confirm}
          >
            <span className="inline-flex items-center gap-2">
              {resolvedLabel}
            </span>
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-neutral-300">
        {t?.("common.deleteConfirmationQuestion", { name: entityName }) ??
          `Are you sure you want to delete ${entityName}?`}
      </p>
      {description ? (
        <p className="mb-3 text-sm text-amber-300">{description}</p>
      ) : null}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </Modal>
  );
}
