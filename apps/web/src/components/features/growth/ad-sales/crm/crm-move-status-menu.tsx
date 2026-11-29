import type { CrmBoardManualStatus, CrmBoardStatus, CrmManualSalesStatus } from "@telegram-system/shared";
import { ArrowRightLeft, CheckCheck } from "lucide-react";
import { ActionMenuItem } from "@/components/ui/action-menu";
import { ActionSubmenu } from "@/components/ui/action-submenu";
import { crmStatusColumns } from "./crm-status-presentation";

export function CrmMoveStatusMenu({ status, effectiveStatus, disabled, onMove, closeOnMove, open, onOpenChange }: {
  status?: CrmManualSalesStatus | null;
  effectiveStatus?: CrmBoardStatus;
  disabled?: boolean;
  onMove: (status: CrmBoardManualStatus | null) => void;
  closeOnMove?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return <ActionSubmenu open={open} onOpenChange={onOpenChange} label="Переместить в статус" icon={<ArrowRightLeft size={16} />}>
    {(dismiss) => crmStatusColumns.map(({ key, label, Icon, iconClass }) => {
      const automatic = key === "NO_REPLY" || key === "SCHEDULED";
      const manualStatus = key === "UNCLASSIFIED" ? null : key;
      return <ActionMenuItem key={key} icon={<Icon size={16} className={iconClass} />}
        disabled={automatic || disabled || manualStatus === (status ?? null)} onClick={() => {
          if (manualStatus === "NO_REPLY" || manualStatus === "SCHEDULED") return;
          onMove(manualStatus);
          if (closeOnMove) dismiss();
        }}>
        {label}{key === effectiveStatus && <CheckCheck size={14} aria-label="Текущий статус" className="ml-auto text-blue-300" />}
      </ActionMenuItem>;
    })}
  </ActionSubmenu>;
}
