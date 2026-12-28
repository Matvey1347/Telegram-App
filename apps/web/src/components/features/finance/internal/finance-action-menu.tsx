"use client";

import { Pencil, Trash2, type LucideIcon } from "lucide-react";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
} from "@/components/features/telegram/telegram/telegram-card-actions-menu";
import { useUiText } from "@/i18n/ui-text";

export function FinanceActionMenu({
  label,
  onEdit,
  onDelete,
  destructiveActionLabel,
  destructiveActionIcon: ActionIcon = Trash2,
  destructive = true,
}: {
  label: string;
  onEdit: () => void;
  onDelete?: () => void;
  destructiveActionLabel?: string;
  destructiveActionIcon?: LucideIcon;
  destructive?: boolean;
}) {
  const tx = useUiText();
  return (
    <TelegramCardActionsMenu label={tx("Actions for {label}", { label })}>
      <TelegramCardMenuAction label={tx("Edit")} icon={<Pencil size={16} />} onClick={onEdit} />
      {onDelete ? (
        <TelegramCardMenuAction
          danger={destructive}
          label={destructiveActionLabel ?? tx("Delete")}
          icon={<ActionIcon size={16} />}
          onClick={onDelete}
        />
      ) : null}
    </TelegramCardActionsMenu>
  );
}
