"use client";

import { Plus, Save } from "lucide-react";
import type { CrossPromotionPlan } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import type { CrossPromotionModalMode } from "./cross-promotion-modal-title";
import { normalizeCrossPromotionModalDraft } from "./cross-promotion-plan-draft";

export function CrossPromotionPlanActions({
  initial, mode, saving, savingDraft, hasTitle, onSaveDraft, onSubmit,
}: {
  initial: CrossPromotionPlan | null;
  mode: CrossPromotionModalMode;
  saving: boolean;
  savingDraft: boolean;
  hasTitle: boolean;
  onSaveDraft: () => void;
  onSubmit: () => void;
}) {
  const editing = mode === "edit";
  const canSaveDraft = initial
    ? initial.status === "DRAFT" &&
      initial.placementPostIds.length === 0 &&
      !initial.activeJob &&
      "formDraft" in initial.publicationPost &&
      normalizeCrossPromotionModalDraft(initial.publicationPost.formDraft) !== null
    : !editing;
  const Icon = editing ? Save : Plus;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {canSaveDraft && (
        <Button type="button" variant="secondary" disabled={saving || savingDraft} onClick={onSaveDraft}>
          <Save size={16} aria-hidden="true" />
          {savingDraft ? "Saving draft…" : "Save draft"}
        </Button>
      )}
      <Button type="button" disabled={saving || savingDraft || (editing && !hasTitle)} onClick={onSubmit}>
        <Icon size={16} aria-hidden="true" />
        {editing ? saving || savingDraft ? "Updating…" : "Update"
          : saving ? "Scheduling…" : initial?.status === "DRAFT" ? "Activate and schedule" : "Create"}
      </Button>
    </div>
  );
}
