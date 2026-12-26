"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { CrossPromotionPlanKind } from "@telegram-system/shared";
import type { CreateSlot } from "@/hooks/use-create-request";
import { BackgroundModalMount } from "@/providers/background-modal-provider";
import type { PromotionKind } from "./cross-promotion-create-steps";
import { CrossPromotionPlanModal } from "./cross-promotion-plan-modal";
import { PromotionKindWindow, usePromotionPlanWindow } from "./use-promotion-plan-window";

const FolderModals = dynamic(() =>
  import("./mutual-promotion/mutual-promotion-folder-modals").then((module) => module.MutualPromotionFolderModals),
);

// An undefined draft lets the window offer its unfinished drafts itself.
type Step = { at: "kind" } | { at: "plan"; kind: CrossPromotionPlanKind; draftId?: string | null } | { at: "folder"; draftId?: string | null };

/** «Взаимопиар» and «Свои каналы» over any page: the window of the promotions page, with its loaders and saving; the type is its tab. */
export function PromotionCreateWindow({ slot, onClose, first = "DIRECT_MUTUAL" }: { slot: CreateSlot | null; onClose: () => void; first?: CrossPromotionPlanKind }) {
  const [kind, setKind] = useState<PromotionKind>(first);
  const [step, setStep] = useState<Step>({ at: "plan", kind: first });
  const openKind = (next: PromotionKind) => setStep(next === "FOLDER" ? { at: "folder" } : { at: "plan", kind: next });
  const planKind = step.at === "plan" ? step.kind : first;
  const { channelsQuery, networksQuery, networksLoading, runPlanAction, saveMutation, saveDraftMutation } =
    usePromotionPlanWindow({ open: step.at === "plan", modalKind: planKind, onSaved: onClose });
  const toKind = () => setStep({ at: "kind" });
  return (
    <>
      <PromotionKindWindow open={step.at === "kind"} kind={kind} onSelect={setKind} onClose={onClose}
        onOpen={(draftId) => setStep(kind === "FOLDER" ? { at: "folder", draftId } : { at: "plan", kind, draftId })} />
      {step.at === "folder" && <FolderModals flow={{ kind: "create", initialDraftId: step.draftId }} onClose={onClose} onBack={toKind} onKind={openKind} />}
      <BackgroundModalMount
        // The promotions page under it keeps a closed window of its own: it must not take this one away.
        id={`vp:${typeof window === "undefined" ? "" : localStorage.getItem("selected-workspace-id") ?? ""}:${planKind}:create-menu`}
        open={step.at === "plan"} onClose={onClose}
      >
        <CrossPromotionPlanModal
          open={step.at === "plan"}
          kind={planKind}
          onBack={toKind}
          onKind={openKind}
          initial={null}
          initialDraftId={step.at === "plan" ? step.draftId : null}
          slot={slot}
          mode="create"
          channels={channelsQuery.data ?? []}
          networks={networksQuery.data ?? []}
          networkOptionsState={networksLoading ? "refreshing" : networksQuery.isError ? "unavailable" : undefined}
          loading={channelsQuery.isLoading}
          saving={saveMutation.isPending}
          onClose={onClose}
          onSubmit={(payload, workspaceId) => runPlanAction(() => saveMutation.mutateAsync({ payload, workspaceId, plan: null }))}
          onSaveDraft={(draft, id) => saveDraftMutation.mutateAsync({ draft, id })}
        />
      </BackgroundModalMount>
    </>
  );
}
