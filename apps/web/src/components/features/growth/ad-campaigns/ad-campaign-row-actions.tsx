"use client";

import { useCampaignText } from "./use-campaign-text";
import { EyeOff, Pencil, Trash2 } from "lucide-react";
import {
  CardActionsMenu,
  CardMenuAction,
} from "@/components/ui/card-actions-menu";
import type { AdCampaign } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

export function AdCampaignRowActions({
  campaign,
  onEdit,
  onDelete,
  onToggleExclude,
}: {
  campaign: AdCampaign;
  onEdit?: (campaign: AdCampaign) => void;
  onDelete?: (campaign: AdCampaign) => void;
  onToggleExclude?: (campaign: AdCampaign, excluded: boolean) => void;
}) {
  const tx = useUiText();
  const t = useCampaignText();
  if (!onEdit && !onToggleExclude && !onDelete) return null;
  return (
    <CardActionsMenu label={tx("Actions for {title}", { title: campaign.title })}>
      {onEdit ? (
        <CardMenuAction
          label={t("Edit campaign")}
          icon={<Pencil size={16} />}
          onClick={() => onEdit(campaign)}
        />
      ) : null}
      {onToggleExclude ? (
        <CardMenuAction
          label={
            campaign.excludeFromAnalytics
              ? t("Include in analytics")
              : t("Exclude from analytics")
          }
          icon={<EyeOff size={16} />}
          onClick={() =>
            onToggleExclude(campaign, !campaign.excludeFromAnalytics)
          }
        />
      ) : null}
      {onDelete ? (
        <CardMenuAction
          label={t("Delete campaign")}
          icon={<Trash2 size={16} />}
          danger
          onClick={() => onDelete(campaign)}
        />
      ) : null}
    </CardActionsMenu>
  );
}
