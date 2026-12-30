"use client";

import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Plus, Trash2 } from "lucide-react";
import type {
  ResolvedEmoji,
  TelegramPublicationSchedule,
  TelegramPublicationScheduleInput,
} from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TemplateCardActions } from "./template-card-actions";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import {
  ErrorState,
  Button,
  Card,
  ConfirmDeleteModal,
  Modal,
  ModalBackButton,
  canonicalizeTimeInputValue,
} from "@/components/ui/primitives";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { timezonePresentations } from "@/lib/timezones";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import {
  PublicationScheduleEditor,
  publicationSlotPurpose,
  sortPublicationSlots,
} from "./publication-schedule-editor";
import { usePublicationScheduleText } from "./use-publication-schedule-text";
import { useUiText } from "@/i18n/ui-text";

const emptyDraft = (title: string): TelegramPublicationScheduleInput => ({
  name: "",
  iconId: null,
  slots: [{ title, kind: "CONTENT", time: "09:00" }],
});

export function PublicationSchedulesModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const timezone = useWorkspaceTimezone();
  const { pushToast } = useAppToast();
  const { v2, ru, say } = usePublicationScheduleText();
  // Kept in the language the window was opened in: a blank form must stay recognisable after a language switch.
  const [firstSlot] = useState(() => say("publicationSchedules.firstSlot"));
  const blankDraft = useCallback(() => emptyDraft(firstSlot), [firstSlot]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] =
    useState<TelegramPublicationScheduleInput>(blankDraft);
  const [draftIcon, setDraftIcon] = useState<ResolvedEmoji | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<TelegramPublicationSchedule | null>(null);
  const schedules = useQuery({
    queryKey: telegramPublicationScheduleKeys.lists(timezone),
    queryFn: telegramPublicationSchedulesApi.list,
  });
  const restoreDraft = useCallback(
    (value: TelegramPublicationScheduleInput) => {
      setDraft({ ...value, slots: sortPublicationSlots(value.slots) });
      setDraftIcon(null);
    },
    [],
  );
  const isMeaningfulDraft = useCallback(
    (value: TelegramPublicationScheduleInput) => {
      const initial = blankDraft();
      return Boolean(
        value.name.trim() ||
        value.iconId ||
        JSON.stringify(value.slots) !== JSON.stringify(initial.slots),
      );
    },
    [blankDraft],
  );
  const modalDrafts = useWorkspaceModalDrafts<TelegramPublicationScheduleInput>({
    namespace: "telegram:publication-schedule:draft",
    workspaceId: selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    open: editorOpen,
    enabled: editingId === null,
    value: draft,
    preview: { title: draft.name || say("publicationSchedules.untitled"), icon: draftIcon },
    createInitialValue: blankDraft,
    onRestore: restoreDraft,
    isMeaningful: isMeaningfulDraft,
  });

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingId(null);
    setDraft(blankDraft());
    setDraftIcon(null);
  };
  const startNew = () => {
    closeEditor();
    setEditorOpen(true);
  };
  const edit = (schedule: TelegramPublicationSchedule) => {
    setEditingId(schedule.id);
    setDraftIcon(schedule.iconPresentation);
    setDraft({
      name: schedule.name,
      iconId: schedule.iconId,
      isDefault: schedule.isDefault,
      slots: sortPublicationSlots(schedule.slots).map(
        ({ id, title, kind, time, position, isActive, isOptional, isForVp }) => ({
          id,
          title,
          kind,
          time,
          position,
          isActive,
          isOptional,
          isForVp,
        }),
      ),
    });
    setEditorOpen(true);
  };
  const save = useMutation({
    mutationFn: () => {
      const payload = {
        ...draft,
        slots: sortPublicationSlots(draft.slots).map((slot, position) => ({
          ...slot,
          position,
          time: canonicalizeTimeInputValue(slot.time) ?? slot.time,
        })),
      };
      return editingId
        ? telegramPublicationSchedulesApi.update(editingId, payload)
        : telegramPublicationSchedulesApi.create(payload);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<TelegramPublicationSchedule[]>(
        telegramPublicationScheduleKeys.lists(timezone),
        (current = []) =>
          current.some((item) => item.id === saved.id)
            ? current.map((item) => (item.id === saved.id ? saved : item))
            : [...current, saved],
      );
      void queryClient.invalidateQueries({ queryKey: telegramPublicationScheduleKeys.all(), refetchType: "none" });
      void queryClient.invalidateQueries({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      });
      if (!editingId) modalDrafts.clearCurrentDraft();
      pushToast(say(editingId ? "publicationSchedules.updated" : "publicationSchedules.created"), "success");
      closeEditor();
    },
    onError: () =>
      pushToast(say("publicationSchedules.saveFailed"), "error"),
  });
  const remove = useMutation({
    mutationFn: telegramPublicationSchedulesApi.remove,
    onSuccess: (_, removedId) => {
      queryClient.setQueryData<TelegramPublicationSchedule[]>(
        telegramPublicationScheduleKeys.lists(timezone),
        (current = []) => current.filter((item) => item.id !== removedId),
      );
      void queryClient.invalidateQueries({
        queryKey: telegramPublicationScheduleKeys.all(),
        refetchType: "none",
      });
      void queryClient.invalidateQueries({
        queryKey: telegramPublicationScheduleKeys.calendarRoot(),
      });
      setDeleteTarget(null);
      closeEditor();
      pushToast(say("publicationSchedules.deleted"), "success");
    },
    onError: () => pushToast(say("publicationSchedules.deleteFailed"), "error"),
  });
  const valid =
    draft.name.trim() &&
    draft.slots.length > 0 &&
    draft.slots.every(
      (slot) => slot.title.trim() && canonicalizeTimeInputValue(slot.time),
    );

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={say("publicationSchedules.title")}
        titleIcon={<CalendarClock size={19} aria-hidden="true" />}
        size="xl"
        loading={save.isPending || remove.isPending}
        footer={
          editorOpen ? (
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                {editingId ? (
                  <Button
                    type="button"
                    variant="danger"
                    onClick={() => {
                      const schedule = schedules.data?.find(
                        (item) => item.id === editingId,
                      );
                      if (schedule) setDeleteTarget(schedule);
                    }}
                  >
                    <Trash2 size={16} /> {say("publicationSchedules.delete")}
                  </Button>
                ) : null}
              </div>
              {!modalDrafts.pendingDrafts.length || editingId ? (
                <Button
                  type="button"
                  disabled={!valid || iconPending}
                  loading={save.isPending}
                  onClick={() => save.mutate()}
                >
                  {say("publicationSchedules.save")}
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
        leadingHeaderAction={editorOpen ? (
          <ModalBackButton label={say("publicationSchedules.back")} onClick={closeEditor} />
        ) : undefined}
        headerAction={v2 && !editorOpen ? (
          <Button type="button" onClick={startNew} aria-label={say("publicationSchedules.new")} className="max-[400px]:w-full">
            <Plus size={16} className="hidden sm:block" /> <span>{say("publicationSchedules.new")}</span>
          </Button>
        ) : undefined}
      >
        {editorOpen && !editingId && modalDrafts.pendingDrafts.length ? (
          <ModalDraftPicker
            ru={ru}
            drafts={modalDrafts.pendingDrafts}
            titleFor={(value) => value.name.trim() || say("publicationSchedules.unfinished")}
            onContinue={(savedDraft) => {
              modalDrafts.continueDraft(savedDraft);
              setDraftIcon(savedDraft.preview?.icon ?? null);
            }}
            onDelete={modalDrafts.deleteDraft}
            onCreateNew={modalDrafts.createNewDraft}
          />
        ) : editorOpen ? (
          <PublicationScheduleEditor
            draft={draft}
            icon={draftIcon}
            onIconChange={(iconId, presentation) => {
              setDraft((current) => ({ ...current, iconId }));
              setDraftIcon(presentation ?? null);
            }}
            onIconPending={setIconPending}
            onChange={setDraft}
          />
        ) : (
          <ScheduleOverview
            schedules={schedules.data ?? []}
            loading={schedules.isLoading}
            error={schedules.isError}
            onCreate={v2 ? undefined : startNew}
            onEdit={edit}
            onDelete={setDeleteTarget}
            deletingId={remove.isPending ? (remove.variables ?? null) : null}
          />
        )}
      </Modal>
      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        entityName={deleteTarget?.name ?? "schedule"}
        description={tx("The schedule and its channel assignments will be permanently removed.")}
        autoCloseOnConfirm={false}
        pending={remove.isPending}
        onConfirm={() =>
          deleteTarget ? remove.mutateAsync(deleteTarget.id) : undefined
        }
      />
    </>
  );
}

function ScheduleOverview({
  schedules,
  loading,
  error,
  onCreate,
  onEdit,
  onDelete,
  deletingId,
}: {
  schedules: TelegramPublicationSchedule[];
  loading: boolean;
  error: boolean;
  /** The classic window has its button here; the new one, in the header. */
  onCreate?: () => void;
  onEdit: (schedule: TelegramPublicationSchedule) => void;
  onDelete: (schedule: TelegramPublicationSchedule) => void;
  deletingId: string | null;
}) {
  const tx = useUiText();
  const { say } = usePublicationScheduleText();
  return (
    <section className="space-y-4">
      {onCreate ? <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-neutral-100">{tx("Workspace plans")}</h3>
          <p className="text-sm text-neutral-400">
            {tx("Create reusable daily slot plans, then select the slots needed by each channel.")}
          </p>
        </div>
        <Button type="button" onClick={onCreate}>
          <Plus size={16} /> {tx("New schedule")}
        </Button>
      </div> : null}
      {loading ? (
        <p className="text-sm text-neutral-400">{say("publicationSchedules.loading")}</p>
      ) : null}
      {error ? (
        <ErrorState text={say("publicationSchedules.loadFailed")} />
      ) : null}
      {!loading && !error && !schedules.length ? (
        <Card className="border-dashed text-center text-sm text-neutral-400">
          {say("publicationSchedules.empty")}
        </Card>
      ) : null}
      <div className={`grid gap-3 md:grid-cols-2 xl:grid-cols-3 ${onCreate ? "" : "grid-cols-1"}`}>
        {schedules.map((schedule) => (
          <Card key={schedule.id} className={`space-y-3 ${onCreate ? "" : "min-w-0"}`}>
            <div className="flex items-start gap-3">
              <IconAvatar
                icon={schedule.iconPresentation}
                label={schedule.name}
                size="md"
                decorative
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-neutral-100">
                  {schedule.name}
                </p>
                <p className="text-xs text-neutral-500">
                  {say("publicationSchedules.counts", { slots: schedule.slots.length, channels: schedule.assignedChannelsCount })}
                </p>
              </div>
              <TemplateCardActions
                editLabel={say("publicationSchedules.editNamed", { name: schedule.name })}
                deleteLabel={say("publicationSchedules.deleteNamed", { name: schedule.name })}
                onEdit={() => onEdit(schedule)}
                onDelete={() => onDelete(schedule)}
                deleteDisabled={deletingId === schedule.id}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {schedule.slots.map((slot) => (
                <span
                  key={slot.id}
                  className="rounded-md border border-neutral-800 bg-neutral-950/60 px-2 py-1 text-xs text-neutral-300"
                >
                  {timezonePresentations(schedule.timezone).find(
                    (timezone) => timezone.value === schedule.timezone,
                  )?.flag ?? "🌐"}{" "}
                  {schedule.timezone} · {slot.time} ·{" "}
                  {say(`publicationSchedules.kind.${publicationSlotPurpose(slot)}`)}
                </span>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
