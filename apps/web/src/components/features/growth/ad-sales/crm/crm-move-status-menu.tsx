import type { CrmBoardManualStatus, CrmBoardStatus, CrmManualSalesStatus } from "@telegram-system/shared";
import { ArrowRightLeft, CheckCheck } from "lucide-react";
import { ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useCrmStatusColumns } from "./use-crm-status-columns";

export function CrmMoveStatusMenu({ status, effectiveStatus, disabled, onMove, closeOnMove, open, onOpenChange }: {
  status?: CrmManualSalesStatus | null;
  effectiveStatus?: CrmBoardStatus;
  disabled?: boolean;
  onMove: (status: CrmBoardManualStatus | null) => void;
  closeOnMove?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useCrmSalesCopy();
  const columns = useCrmStatusColumns();
  return <ActionSubmenu open={open} onOpenChange={onOpenChange} label={t("crmClients.status.move")} icon={<ArrowRightLeft size={16} />}>
    {(dismiss) => columns.map(({ key, Icon, iconClass }) => {
      const automatic = key === "NO_REPLY" || key === "SCHEDULED";
      const manualStatus = key === "UNCLASSIFIED" ? null : key;
      return <ActionMenuItem key={key} icon={<Icon size={16} className={iconClass} />}
        disabled={automatic || disabled || manualStatus === (status ?? null)} onClick={() => {
          if (manualStatus === "NO_REPLY" || manualStatus === "SCHEDULED") return;
          onMove(manualStatus);
          if (closeOnMove) dismiss();
        }}>
        {t(`crmClients.status.${key}`)}{key === effectiveStatus && <CheckCheck size={14} aria-label={t("crmClients.status.current")} className="ml-auto text-blue-300" />}
      </ActionMenuItem>;
    })}
  </ActionSubmenu>;
}
