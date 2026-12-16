"use client";

import { Trash2 } from "lucide-react";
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
  return (
    <Modal
      open
      loading={pending}
      onClose={() => { if (!pending) onClose(); }}
      title={t?.("common.confirmDeletion") ?? "Confirm deletion"}
      titleIcon={<Trash2 size={18} aria-hidden="true" />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t?.("common.cancel") ?? "Cancel"}
          </Button>
          <Button
            variant="danger"
            loading={pending}
            aria-busy={pending}
            onClick={() => {
              if (autoCloseOnConfirm) onClose();
              void Promise.resolve(onConfirm()).catch(() => undefined);
            }}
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
