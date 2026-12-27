"use client";

import { Button, Modal } from "@/components/ui/primitives";
import { useCrmSalesCopy } from "./crm-sales-copy";
import type { CrmBoardManualStatus } from "@telegram-system/shared";

export function CrmSharedStatusDialog({ count, person, status, pending, error, onClose, onChoose }: {
  count: number | null;
  person: string;
  status: CrmBoardManualStatus | null;
  pending: boolean;
  error: boolean;
  onClose: () => void;
  onChoose: (choice: "PERSON" | "ALL") => void;
}) {
  const t = useCrmSalesCopy();
  return <Modal open={count !== null} onClose={onClose} title={t("crmDetails.sharedStatusTitle")} size="sm" loading={pending}>
    <p className="mb-3 break-words font-medium">{person} → {t(`crmClients.status.${status ?? "UNCLASSIFIED"}`)}</p>
    <p>{t("crmDetails.sharedStatusBody", { count: count ?? 0 })}</p>
    <p className="mt-3 text-sm text-neutral-400">{t("crmDetails.sharedStatusNote")}</p>
    {error && <p role="alert" className="mt-3 text-sm text-rose-300">{t("crmDetails.sharedStatusChanged")}</p>}
    <div className="mt-5 flex flex-wrap gap-2">
      <Button className="max-w-full whitespace-normal" disabled={pending} onClick={() => onChoose("PERSON")}>{t("crmDetails.sharedStatusPerson")}</Button>
      <Button className="max-w-full whitespace-normal" disabled={pending} onClick={() => onChoose("ALL")}>{t("crmDetails.sharedStatusAll", { count: count ?? 0 })}</Button>
      <Button variant="secondary" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
    </div>
  </Modal>;
}
