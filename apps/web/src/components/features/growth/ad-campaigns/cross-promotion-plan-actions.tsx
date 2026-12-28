"use client";

import { Plus, Save } from "lucide-react";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import type { CrossPromotionModalMode } from "./cross-promotion-modal-title";
import { normalizeCrossPromotionModalDraft } from "./cross-promotion-plan-draft";
import { useUiText } from "@/i18n/ui-text";

/** A plan in the schedule must never be overwritten by a draft. */
export function canSaveCrossPromotionDraft(initial: CrossPromotionPlan | null, mode: CrossPromotionModalMode) {
  return initial
    ? initial.status === "DRAFT" &&
      initial.placementPostIds.length === 0 &&
      !initial.activeJob &&
      "formDraft" in initial.publicationPost &&
      normalizeCrossPromotionModalDraft(initial.publicationPost.formDraft) !== null
    : mode !== "edit";
}

export function isLegacyCrossPromotionDraft(initial: CrossPromotionPlan | null, canSaveDraft: boolean) {
  return initial?.status === "DRAFT" && !initial.activeJob &&
    initial.placementPostIds.length === 0 && !canSaveDraft;
}

export function CrossPromotionPlanActions({
  initial, mode, saving, savingDraft, onSaveDraft, onSubmit,
}: {
  initial: CrossPromotionPlan | null;
  mode: CrossPromotionModalMode;
  saving: boolean;
  savingDraft: boolean;
  onSaveDraft: () => void;
  onSubmit: () => void;
}) {
  const tx = useUiText();
  const editing = mode === "edit";
  const canSaveDraft = canSaveCrossPromotionDraft(initial, mode);
  const Icon = editing ? Save : Plus;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {canSaveDraft && (
        <Button type="button" variant="secondary" disabled={saving || savingDraft} onClick={onSaveDraft}>
          <Save size={16} aria-hidden="true" />
          {savingDraft ? tx("Saving draft…") : tx("Save draft")}
        </Button>
      )}
      <Button type="button" disabled={saving || savingDraft} onClick={onSubmit}>
        <Icon size={16} aria-hidden="true" />
        {editing ? saving || savingDraft ? tx("Updating…") : tx("Update")
          : saving ? tx("Scheduling…") : initial?.status === "DRAFT" ? tx("Activate and schedule") : tx("Create")}
      </Button>
    </div>
  );
}
