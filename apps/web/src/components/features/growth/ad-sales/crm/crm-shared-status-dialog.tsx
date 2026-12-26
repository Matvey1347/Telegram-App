"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { useCrmSalesCopy } from "./crm-sales-copy";

export function CrmSharedStatusDialog({ count, pending, error, onClose, onChoose }: {
  count: number | null;
  pending: boolean;
  error: boolean;
  onClose: () => void;
  onChoose: (choice: "PERSON" | "ALL") => void;
}) {
  const t = useCrmSalesCopy();
  return <Modal open={count !== null} onClose={onClose} title={t("crmDetails.sharedStatusTitle")} size="sm" loading={pending}>
    <p>{t("crmDetails.sharedStatusBody", { count: count ?? 0 })}</p>
    <p className="mt-3 text-sm text-neutral-400">{t("crmDetails.sharedStatusNote")}</p>
    {error && <p role="alert" className="mt-3 text-sm text-rose-300">{t("crmDetails.sharedStatusChanged")}</p>}
    <div className="mt-5 flex flex-wrap gap-2">
      <Button disabled={pending} onClick={() => onChoose("PERSON")}>{t("crmDetails.sharedStatusPerson")}</Button>
      <Button disabled={pending} onClick={() => onChoose("ALL")}>{t("crmDetails.sharedStatusAll", { count: count ?? 0 })}</Button>
      <Button disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
    </div>
  </Modal>;
}
