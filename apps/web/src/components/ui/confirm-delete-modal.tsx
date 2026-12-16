"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const working = pending || busy;
  const confirm = () => {
    if (working) return;
    if (!autoCloseOnConfirm) {
      void Promise.resolve(onConfirm()).catch(() => undefined);
      return;
    }
    // Wait for the action: loader in the body, close on success, stay open on failure.
    const result = onConfirm();
    if (!result || typeof (result as Promise<unknown>).then !== "function") {
      onClose();
      return;
    }
    setBusy(true);
    void (result as Promise<unknown>).then(
      () => { if (mounted.current) onClose(); },
      () => undefined,
    ).finally(() => { if (mounted.current) setBusy(false); });
  };
  const resolvedLabel =
    label ?? t?.("common.confirmDeletion") ?? "Confirm deletion";
  return (
    <Modal
      open
      loading={working}
      onClose={() => { if (!working) onClose(); }}
      title={t?.("common.confirmDeletion") ?? "Confirm deletion"}
      titleIcon={<Trash2 size={18} aria-hidden="true" />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={working} onClick={onClose}>
            {t?.("common.cancel") ?? "Cancel"}
          </Button>
          <Button
            variant="danger"
            loading={working}
            aria-busy={working}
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
