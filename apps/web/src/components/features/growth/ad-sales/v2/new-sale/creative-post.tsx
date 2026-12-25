"use client";

import { Select } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { useWorkspaceCreativeOptions } from "@/hooks/use-workspace-creative-options";
import { useI18n } from "@/providers/i18n-provider";
import type { PlacementManagedPostDraft } from "../../placement-post/placement-post-composer";

/** A post from the workspace's saved creatives. */
export function CreativePost({ workspaceId, value, onChoose }: { workspaceId?: string | null; value: string; onChoose: (id: string, draft: PlacementManagedPostDraft) => void }) {
  const { t } = useI18n(), { items, loading, failed } = useWorkspaceCreativeOptions(workspaceId);
  // A creative without any text or media has nothing to publish.
  const usable = items.filter(item => item.post || item.text.trim()), chosen = usable.find(item => item.id === value);
  return <div className="pt-3">
    <StepField label={t("newSale.postCreative")} plain hint={failed ? <span role="alert" className="text-rose-300">{t("newSale.creativesFailed")}</span>
      : loading ? t("common.loading") : !usable.length ? t("newSale.noCreatives") : chosen?.attachment && !chosen.post ? t("newSale.creativeFile") : undefined}>
      <Select aria-label={t("newSale.postCreative")} value={chosen ? value : ""} disabled={!usable.length} onChange={event => {
        const item = usable.find(candidate => candidate.id === event.target.value);
        if (item) onChoose(item.id, { title: item.title, ...(item.post ?? { text: item.text, imageUrls: [], buttonRows: [] }) });
      }}>
        <option value="" disabled hidden>{t("newSale.chooseCreative")}</option>
        {usable.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </Select>
    </StepField>
  </div>;
}
