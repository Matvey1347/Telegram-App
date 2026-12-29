"use client";

import { EyeOff, Pencil, Trash2, TrendingUp } from "lucide-react";
import {
  CardActionsMenu,
  CardMenuAction,
} from "@/components/ui/card-actions-menu";
import type { AdHypothesis } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

export function ClassicHypothesisRowActions({
  hypothesis,
  onOpenHistory,
  onEdit,
  onToggleExclude,
  onDelete,
}: {
  hypothesis: AdHypothesis;
  onOpenHistory: (hypothesis: AdHypothesis) => void;
  onEdit?: (hypothesis: AdHypothesis) => void;
  onToggleExclude?: (
    hypothesis: AdHypothesis,
    excludeFromAnalytics: boolean,
  ) => void;
  onDelete?: (hypothesis: AdHypothesis) => void;
}) {
  const tx = useUiText();
  return (
    <CardActionsMenu label={tx("Actions for {name}", { name: hypothesis.name })}>
      <CardMenuAction
        label={tx("Open trend")}
        icon={<TrendingUp size={16} />}
        onClick={() => onOpenHistory(hypothesis)}
      />
      {hypothesis.isSystem ? null : (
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
      )}
    </CardActionsMenu>
  );
}
