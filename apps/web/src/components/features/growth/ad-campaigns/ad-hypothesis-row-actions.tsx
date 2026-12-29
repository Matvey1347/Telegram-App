"use client";

import { EyeOff, Pencil, Trash2 } from "lucide-react";
import {
  CardActionsMenu,
  CardMenuAction,
} from "@/components/ui/card-actions-menu";
import type { AdHypothesis } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

export function AdHypothesisRowActions({
  hypothesis,
  onEdit,
  onToggleExclude,
  onDelete,
}: {
  hypothesis: AdHypothesis;
  onEdit?: (hypothesis: AdHypothesis) => void;
  onToggleExclude?: (
    hypothesis: AdHypothesis,
    excludeFromAnalytics: boolean,
  ) => void;
  onDelete?: (hypothesis: AdHypothesis) => void;
}) {
  const tx = useUiText();
  if (hypothesis.isSystem || !(onEdit || onToggleExclude || onDelete)) return null;
  return (
    <CardActionsMenu label={tx("Actions for {name}", { name: hypothesis.name })}>
      {
        <>
          {onEdit ? <CardMenuAction
            label={tx("Edit hypothesis")}
            icon={<Pencil size={16} />}
            onClick={() => onEdit(hypothesis)}
          /> : null}
          {onToggleExclude ? <CardMenuAction
            label={
              hypothesis.allCampaignsExcludedFromAnalytics
                ? tx("Include campaigns in analytics")
                : tx("Exclude campaigns from analytics")
            }
            icon={<EyeOff size={16} />}
            onClick={() =>
              onToggleExclude(
                hypothesis,
                !hypothesis.allCampaignsExcludedFromAnalytics,
              )
            }
          /> : null}
          {onDelete ? <CardMenuAction
            label={tx("Delete hypothesis")}
            icon={<Trash2 size={16} />}
            danger
            onClick={() => onDelete(hypothesis)}
          /> : null}
        </>
      }
    </CardActionsMenu>
  );
}
