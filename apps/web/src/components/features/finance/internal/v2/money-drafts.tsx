import { useState } from "react";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { ExitDialog } from "@/components/ui/v2/exit-dialog";
import { Modal } from "@/components/ui/v2/modal";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { useI18n } from "@/providers/i18n-provider";
import type { MoneyKind, MoneyValues } from "./forms";

type Session = { kind: MoneyKind; values: MoneyValues };

function normalize(value: unknown): Session | null {
  const draft = value as Session | null;
  if (!draft?.values || !["expense", "income", "transfer"].includes(draft.kind)) return null;
  const { transaction, transfer } = draft.values;
  if (draft.kind === "transfer" ? !transfer : !transaction) return null;
  if (transaction && transaction.type !== "expense" && transaction.type !== "income") return null;
  // Empty number inputs become null in JSON. A missing receipt must still follow the withdrawal.
  return { kind: draft.kind, values: { ...draft.values,
    transaction: transaction && { ...transaction, amount: transaction.amount ?? Number.NaN },
    transfer: transfer && { ...transfer, fromAmount: transfer.fromAmount ?? undefined, toAmount: transfer.toAmount ?? undefined },
  } };
}

export function useMoneyDrafts(scope: string, start: MoneyKind, onClose: () => void, saving?: boolean) {
  const { t, locale } = useI18n();
  const seed = (): Session => ({ kind: start, values: {} });
  // Only the seed changes on restore/tab navigation. Feeding live values back as defaults resets react-hook-form.
  const [state, setState] = useState(seed);
  const [current, update] = useState<Session | null>(null);
  const [restored, setRestored] = useState(false);
  const [asking, ask] = useState(false);
  const drafts = useWorkspaceModalDrafts<Session | null>({
    namespace: "finance:record:" + scope, workspaceId: selectedWorkspaceDraftScope(), schemaVersion: 1,
    open: true, enabled: true, value: current, createInitialValue: () => null, normalize,
    isMeaningful: value => value !== null,
    onRestore: value => { setRestored(!!value); setState(value ?? seed()); update(value); ask(false); },
    previewFor: value => {
      if (!value) return;
      const { transaction, transfer } = value.values;
      const moving = value.kind === "transfer";
      const amount = moving ? transfer?.fromAmount : transaction?.amount;
      return { title: [t(`moneyForm.${value.kind}`), amount].filter(Boolean).join(" · "),
        subtitle: moving ? transfer?.description : transaction?.description };
    },
  });
  const picker = drafts.pendingDrafts.length > 0 && <Modal open onClose={onClose} title={t("moneyForm.finance")}>
    <ModalDraftPicker ru={locale === "ru"} drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft}
      onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />
  </Modal>;
  const exit = <ExitDialog open={asking} onStay={() => ask(false)} onSave={onClose}
    onDiscard={() => { drafts.clearCurrentDraft(); onClose(); }} />;
  const switchTab = (next: Session) => {
    setState(next);
    if (current) update(next);
  };
  return { state, activeDraft: !!current, restored, switchTab, update, picker, exit, clear: drafts.clearCurrentDraft,
    close: () => { if (!saving) { if (current) ask(true); else onClose(); } } };
}
