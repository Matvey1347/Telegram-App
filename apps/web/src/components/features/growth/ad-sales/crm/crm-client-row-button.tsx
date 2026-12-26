"use client";

import { useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button, ConfirmActionModal } from "@/components/ui/primitives";
import { useClientChange, useLinkText } from "./crm-client-link-text";

export function RowButton({ label, icon, disabled, onClick }: {
  label: string; icon: ReactNode; disabled?: boolean; onClick: () => void;
}) {
  return (
    <Button type="button" variant="secondary" className="h-8 w-8 shrink-0 px-0" aria-label={label} title={label}
      disabled={disabled} onClick={onClick}>
      {icon}
    </Button>
  );
}

/** Deletes for good after a question; what a deal had is refused by the server and stays. */
export function DeleteButton({ advertiserId, name, hint, onDelete }: {
  advertiserId: string; name: string; hint: "crmClients.channels.deleteHint" | "crmClients.links.deleteHint"; onDelete: () => Promise<unknown>;
}) {
  const { t } = useLinkText();
  const change = useClientChange(advertiserId);
  const [open, setOpen] = useState(false);
  return (
    <>
      <RowButton label={t("crmClients.links.deleteNamed", { name })} icon={<Trash2 size={14} aria-hidden="true" />}
        onClick={() => { change.reset(); setOpen(true); }} />
      <ConfirmActionModal open={open} entityName={name} label={t("crmClients.links.delete")} description={t(hint)}
        error={change.errorKey ? t(change.errorKey) : undefined}
        onClose={() => setOpen(false)} onConfirm={() => change.mutateAsync(onDelete)} />
    </>
  );
}
