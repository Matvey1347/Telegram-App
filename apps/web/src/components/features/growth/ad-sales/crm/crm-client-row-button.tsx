"use client";

import { useState } from "react";
import { ConfirmActionModal, IconButton } from "@/components/ui/primitives";
import { useClientChange, useLinkText } from "./crm-client-link-text";

/** Deletes for good after a question; what a deal had is refused by the server and stays. */
export function DeleteButton({ advertiserId, name, hint, onDelete }: {
  advertiserId: string; name: string; hint: "crmClients.channels.deleteHint" | "crmClients.links.deleteHint"; onDelete: () => Promise<unknown>;
}) {
  const { t } = useLinkText();
  const change = useClientChange(advertiserId, hint === "crmClients.channels.deleteHint");
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton kind="delete" size="sm" aria-label={t("crmClients.links.deleteNamed", { name })} title={t("crmClients.links.deleteNamed", { name })}
        onClick={() => { change.reset(); setOpen(true); }} />
      <ConfirmActionModal open={open} entityName={name} label={t("crmClients.links.delete")} description={t(hint)}
        error={change.errorKey ? t(change.errorKey) : undefined}
        onClose={() => setOpen(false)} onConfirm={() => change.mutateAsync(onDelete)} />
    </>
  );
}
