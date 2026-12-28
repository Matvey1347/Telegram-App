"use client";

import type {
  CreateMutualPromotionFolderPayload,
  MutualPromotionFolderDetail,
} from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import {
  Button,
  ErrorState,
  FormError,
  LoadingState,
  Modal,
  ModalBackButton,
} from "@/components/ui/primitives";
import {
  folderDraftInstants,
  resolveFolderDraftTitle,
  type FolderDraft,
} from "./mutual-promotion-form-types";
import { MutualPromotionParticipantsEditor } from "./mutual-promotion-participants-editor";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useMutualPromotionFolderForm } from "./use-mutual-promotion-folder-form";
import { MutualPromotionFolderDetails } from "./mutual-promotion-folder-details";
import { useUiText } from "@/i18n/ui-text";

function validateDraft(draft: FolderDraft, timezone: string) {
  if (!draft.title.trim()) return "Enter a folder title.";
  if (
    !draft.startsDate ||
    !draft.startsTime ||
    !draft.endsDate ||
    !draft.endsTime
  )
    return "Set both the start and end date and time.";
  const { startsAt, endsAt } = folderDraftInstants(draft, timezone);
  if (!startsAt || !endsAt) return "Check the folder date and time.";
  if (Date.parse(endsAt) <= Date.parse(startsAt))
    return "The end must be later than the start.";
  if (!draft.participants.length)
    return "Select at least one participating channel.";
  if (draft.participants.some((participant) => !participant.inviteLinkId)) {
    return "Select an invite link for every participating channel.";
  }
  if (draft.bulkExpense.enabled && !draft.bulkExpense.accountId) {
    return "Select the Finance account for the shared expense.";
  }
  if (
    draft.bulkExpense.enabled &&
    (!/^\d+(?:\.\d{1,2})?$/.test(draft.bulkExpense.totalAmount.trim()) ||
      !Number.isSafeInteger(
        Math.round(Number(draft.bulkExpense.totalAmount) * 100),
      ))
  ) {
    return "Enter a valid total expense to split across the channels.";
  }
  if (
    !draft.bulkExpense.enabled &&
    draft.participants.some(
      (participant) =>
        participant.role === "PAID" &&
        Boolean(participant.amount) !== Boolean(participant.accountId),
    )
  ) {
    return "For a paid-channel expense, select both an account and an amount.";
  }
  return null;
}

export function toPayload(
  draft: FolderDraft,
  timezone: string,
): CreateMutualPromotionFolderPayload {
  const { startsAt, endsAt } = folderDraftInstants(draft, timezone);
  return {
    title: resolveFolderDraftTitle(draft),
    titleTemplate: draft.title.trim(),
    startsAt,
    endsAt,
    notes: draft.notes.trim() || null,
    expenseAllocation: draft.bulkExpense.enabled
      ? {
          mode: "EQUAL",
          accountId: draft.bulkExpense.accountId,
          totalAmount: Number(draft.bulkExpense.totalAmount),
        }
      : null,
    participants: draft.participants.map((participant) => ({
      telegramChannelId: participant.channelId,
      role: draft.bulkExpense.enabled ? "PAID" : participant.role,
      inviteLinkId: participant.inviteLinkId,
      expense:
        !draft.bulkExpense.enabled &&
        participant.role === "PAID" &&
        participant.accountId &&
        participant.amount
          ? {
              accountId: participant.accountId,
              amount: Number(participant.amount),
            }
          : null,
    })),
  };
}

export function MutualPromotionFolderFormModal({
  open,
  folder,
  onBack,
  initialDraftId,
  timezone,
  channels,
  accounts,
  resourcesLoading,
  resourcesError,
  saving,
  onClose,
  onSubmit,
}: {
  open: boolean;
  folder: MutualPromotionFolderDetail | null;
  onBack?: () => void;
  initialDraftId?: string | null;
  timezone: string;
  channels: TelegramChannel[];
  accounts: Account[];
  resourcesLoading: boolean;
  resourcesError: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateMutualPromotionFolderPayload) => Promise<void>;
}) {
  const tx = useUiText();
  const {
    draft,
    updateDraft,
    error,
    setError,
    isMeaningfulDraft,
    modalDrafts,
    titlePreview,
    allPaid,
    resolvedDraft,
    inviteLinksQuery,
    initialInviteLinksQuery,
    allLinksRequested,
    requestAllLinks,
    registerInviteLink,
  } = useMutualPromotionFolderForm({ open, folder, timezone, initialDraftId });

  const submit = async () => {
    const problem = validateDraft(resolvedDraft, timezone);
    const validationError = problem && tx(problem);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    try {
      await onSubmit(toPayload(resolvedDraft, timezone));
      modalDrafts.clearCurrentDraft();
    } catch {
      setError(
        tx("Could not save the folder. Check the selected links and dates."),
      );
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        folder ? tx("Edit mutual-promotion folder") : tx("New mutual-promotion folder")
      }
      leadingHeaderAction={
        onBack && !saving ? (
          <ModalBackButton label={tx("Back to promotion types")} onClick={onBack} />
        ) : null
      }
      size="xl"
      loading={saving}
      footer={
        modalDrafts.pendingDrafts.length ? undefined : (
          <div className="space-y-2">
            <FormError message={error ?? undefined} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  if (!folder) modalDrafts.showDraftPicker();
                  onClose();
                }}
                disabled={
                  saving ||
                  Boolean(
                    !folder &&
                    (!modalDrafts.currentDraft || !isMeaningfulDraft(draft)),
                  )
                }
                className="w-full sm:w-auto"
              >
                {folder ? tx("Cancel") : tx("Save draft")}
              </Button>
              <Button
                type="button"
                onClick={() => void submit()}
                loading={saving}
                disabled={resourcesLoading || resourcesError}
                className="w-full sm:w-auto"
              >
                {folder
                  ? tx("Save changes")
                  : allPaid
                    ? tx("Create folder")
                    : tx("Create folder & add posts")}
              </Button>
            </div>
          </div>
        )
      }
    >
      {modalDrafts.pendingDrafts.length ? (
        <ModalDraftPicker
          drafts={modalDrafts.pendingDrafts}
          titleFor={(form) =>
            form.title.trim() || tx("Unfinished mutual-promotion draft")
          }
          onContinue={modalDrafts.continueDraft}
          onDelete={modalDrafts.deleteDraft}
          onCreateNew={modalDrafts.createNewDraft}
        />
      ) : (
        <>
          <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <MutualPromotionFolderDetails
              draft={draft}
              titlePreview={titlePreview}
              editing={Boolean(folder)}
              allPaid={allPaid}
              onChange={updateDraft}
            />
            {resourcesLoading ? (
              <LoadingState text={tx("Loading channels and accounts…")} />
            ) : resourcesError ? (
              <ErrorState text={tx("Could not load channels or finance accounts.")} />
            ) : (
              <MutualPromotionParticipantsEditor
                channels={channels}
                accounts={accounts}
                participants={resolvedDraft.participants}
                bulkExpense={draft.bulkExpense}
                inviteLinks={
                  inviteLinksQuery.data ??
                  initialInviteLinksQuery.data ??
                  folder?.participants.map((participant) => ({
                    ...participant.inviteLink,
                    telegramChannelId: participant.telegramChannelId,
                    requestedCount: 0,
                    isRevoked: false,
                    isDefaultForChannel: false,
                    available: true,
                    unavailableReason: null,
                  })) ??
                  []
                }
                inviteLinksLoading={
                  (allLinksRequested && inviteLinksQuery.isFetching) ||
                  initialInviteLinksQuery.isFetching
                }
                onInviteLinksOpen={requestAllLinks}
                onRegisterInviteLink={async (channelId, url) => {
                  await registerInviteLink.mutateAsync({ channelId, url });
                }}
                onChange={({ participants, bulkExpense }) =>
                  updateDraft({ ...draft, participants, bulkExpense })
                }
              />
            )}
          </div>
          {inviteLinksQuery.isError ? (
            <FormError message={tx("Could not load available invite links.")} />
          ) : null}
        </>
      )}
    </Modal>
  );
}
