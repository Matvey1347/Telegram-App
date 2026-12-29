"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Plus } from "lucide-react";
import type { CrmContact } from "@telegram-system/shared";
import {
  Button,
  DateInput,
  FormField,
  Input,
  Modal,
  ModalBackButton,
  TimeInput,
  isValidTimeInputValue,
  localDateTimeInputToIso,
} from "@/components/ui/primitives";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { formatDateTime } from "@/lib/date-format";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { useUiText } from "@/i18n/ui-text";



function defaultReminderDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultReminderTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function CrmContactTasks({
  contact,
  canEdit,
}: {
  contact: Pick<CrmContact, "id" | "ownerMemberId">;
  canEdit: boolean;
}) {
  const tx = useUiText();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("⏰");
  const [dueDate, setDueDate] = useState(defaultReminderDate);
  const [dueTime, setDueTime] = useState(defaultReminderTime);
  const [assignedMemberId, setAssignedMemberId] = useState(
    () => contact.ownerMemberId ?? "",
  );
  const query = useQuery({
    queryKey: telegramCrmKeys.contactTasks(contact.id),
    queryFn: () =>
      telegramAdSalesApi.listCrmTasks({
        advertiserId: contact.id,
        page: 1,
        pageSize: 25,
      }),
  });
  const refresh = async () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: telegramCrmKeys.contactTasks(contact.id) }),
      queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactDetail(contact.id),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactLists(),
      }),
    ]);
  const create = useMutation({
    mutationFn: () =>
      telegramAdSalesApi.createAdvertiserTask(contact.id, {
        type: "MANUAL",
        assignedMemberId,
        priority: "NORMAL",
        title: title.trim(),
        metadata: { emoji: emoji.trim().slice(0, 16) || null },
        dueAt: localDateTimeInputToIso(dueDate, dueTime)!,
      }),
    onSuccess: async () => {
      setTitle("");
      setEmoji("⏰");
      setDueDate(defaultReminderDate());
      setDueTime(defaultReminderTime());
      setCreating(false);
      await refresh();
    },
  });
  const complete = useMutation({
    mutationFn: (taskId: string) => telegramAdSalesApi.completeCrmTask(taskId),
    onSuccess: refresh,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      title.trim() &&
      dueDate &&
      isValidTimeInputValue(dueTime) &&
      assignedMemberId
    )
      create.mutate();
  };

  return (
    <div className="space-y-4">
      {canEdit ? (
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>
            <Plus size={16} />{" "}{tx("Add reminder")}
          </Button>
        </div>
      ) : null}
      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={tx("Add reminder")}
        size="sm"
        loading={create.isPending}
        footer={
          <div className="flex justify-end">
            <Button
              type="submit"
              form="crm-reminder-form"
              loading={create.isPending}
              disabled={
                !assignedMemberId ||
                !title.trim() ||
                !dueDate ||
                !isValidTimeInputValue(dueTime)
              }
            >
              {tx("Add reminder")}
            </Button>
          </div>
        }
        allowOverflow
        leadingHeaderAction={
          <ModalBackButton label={tx("Back to tasks")} onClick={() => setCreating(false)} />
        }
      >
        <form id="crm-reminder-form" onSubmit={submit} className="space-y-3">
          <IconNameField
            label={tx("Reminder text")}
            picker={{
              compact: true, ariaLabel: tx("Reminder emoji"), icon: { type: "unicode", value: emoji },
              onChange: () => undefined, onEmojiChange: (value) => setEmoji(value ?? "⏰"),
            }}
            input={{
              value: title, onChange: (event) => setTitle(event.target.value),
              placeholder: tx("Reminder text"), "aria-label": tx("Reminder text"), required: true, autoFocus: true,
            }}
            classic={(picker, input) => <div className="flex items-center gap-2">{picker}{input}</div>}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <FormField label={tx("Reminder owner")}>
                <MemberSelect
                  value={assignedMemberId}
                  onChange={setAssignedMemberId}
                  defaultToCurrent
                  allowAssignOthers
                  disabled={create.isPending}
                />
              </FormField>
            </div>
            <FormField label={tx("Date")}>
              <DateInput
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                aria-label={tx("Task due date")}
                required
              />
            </FormField>
            <FormField label={tx("Time")}>
              <TimeInput
                value={dueTime}
                onChange={(event) => setDueTime(event.target.value)}
                aria-label={tx("Task due time")}
                required
              />
            </FormField>
          </div>
          {!assignedMemberId ? (
            <p className="text-xs text-amber-300">
              {tx("Select who should receive this reminder.")}
            </p>
          ) : null}
          {create.error ? (
            <p className="text-xs text-rose-300">{tx("Reminder could not be created.")}</p>
          ) : null}
        </form>
      </Modal>
      {query.isLoading ? (
        <p className="py-6 text-sm text-neutral-500">{tx("Loading reminders…")}</p>
      ) : null}
      {query.error ? (
        <div className="py-4">
          <p className="mb-2 text-sm text-rose-300">
            {tx("Reminders could not be loaded.")}
          </p>
          <Button variant="secondary" onClick={() => query.refetch()}>
            {tx("Retry")}
          </Button>
        </div>
      ) : null}
      {!query.isLoading && !query.error && !query.data?.items.length ? (
        <p className="flex items-center gap-2 rounded-lg border border-dashed border-neutral-800 px-3 py-4 text-sm text-neutral-500">
          <BellRing size={16} className="text-amber-300" />
          {tx("No reminders yet — add one for the next follow-up.")}
        </p>
      ) : null}
      {query.data?.items.length ? (
        <ol className="space-y-2">
          {query.data.items.map((task) => {
            const open =
              task.status === "OPEN" || task.status === "IN_PROGRESS";
            return (
              <li
                key={task.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-neutral-800 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-white">
                    {typeof task.metadata?.emoji === "string"
                      ? `${task.metadata.emoji} `
                      : ""}
                    {task.title}
                  </p>
                  <p className="mt-1 text-xs text-neutral-500">
                    {task.status}{" "}{tx("· due")}{" "}{formatDateTime(task.dueAt)}
                  </p>
                </div>
                {canEdit && open ? (
                  <Button
                    variant="secondary"
                    disabled={complete.isPending}
                    onClick={() => complete.mutate(task.id)}
                  >
                    {tx("Complete")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      {complete.error ? (
        <p className="text-sm text-rose-300">{tx("Task could not be completed.")}</p>
      ) : null}
    </div>
  );
}
