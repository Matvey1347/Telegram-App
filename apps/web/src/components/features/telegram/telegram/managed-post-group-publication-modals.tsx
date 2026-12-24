"use client";

import { useMemo, useState } from "react";
import { type PostGroup } from "@/lib/api";
import {
  Button,
  DateInput,
  FormField,
  Input,
  Modal,
  TimeInput,
  localDateTimeInputToDate,
} from "@/components/ui/primitives";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";

type GroupActionProps = {
  open: boolean;
  onClose: () => void;
  /** Maps a failed request to the one error alert; defaults to the server message. */
  errorMessage?: (error: unknown) => string;
};

async function runGroupAction(
  action: ReturnType<typeof useModalAction>,
  onClose: () => void,
  errorMessage: GroupActionProps["errorMessage"],
  request: () => Promise<void>,
) {
  const result = await action.run(request, { errorMessage });
  if (result.status === "success") onClose();
}

function GroupModalFooter({
  onClose,
  onConfirm,
  confirmLabel,
  pending,
  disabled = false,
}: {
  onClose: () => void;
  onConfirm: () => void;
  confirmLabel: string;
  pending: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-2">
      <Button variant="secondary" onClick={onClose}>
        {t("common.cancel")}
      </Button>
      <Button disabled={disabled} loading={pending} onClick={onConfirm}>
        {confirmLabel}
      </Button>
    </div>
  );
}

export function PublishGroupModal({
  open,
  onClose,
  onSubmit,
  errorMessage,
}: GroupActionProps & {
  onSubmit: (options: {
    includeScheduled: boolean;
    includeFailed: boolean;
    republishPublished: boolean;
  }) => Promise<void>;
}) {
  const { t } = useI18n();
  const [includeScheduled, setIncludeScheduled] = useState(true);
  const [includeFailed, setIncludeFailed] = useState(true);
  const [republishPublished, setRepublishPublished] = useState(false);
  const action = useModalAction();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("telegram.posts.groups.publishAllTitle")}
      loading={action.pending}
      footer={
        <GroupModalFooter
          onClose={onClose}
          pending={action.pending}
          confirmLabel={t("telegram.posts.groups.publishAllAction")}
          onConfirm={() =>
            void runGroupAction(action, onClose, errorMessage, () =>
              onSubmit({ includeScheduled, includeFailed, republishPublished }),
            )
          }
        />
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-neutral-300">
          {t("telegram.posts.groups.publishDescription")}
        </p>
        {[
          [
            t("telegram.posts.groups.includeScheduled"),
            includeScheduled,
            setIncludeScheduled,
          ],
          [
            t("telegram.posts.groups.retryFailed"),
            includeFailed,
            setIncludeFailed,
          ],
          [
            t("telegram.posts.groups.republishPublished"),
            republishPublished,
            setRepublishPublished,
          ],
        ].map(([label, checked, setter]) => (
          <label
            key={String(label)}
            className="flex items-center gap-2 text-sm"
          >
            <input
              type="checkbox"
              checked={checked as boolean}
              onChange={(event) =>
                (setter as (value: boolean) => void)(event.target.checked)
              }
            />
            {label as string}
          </label>
        ))}
      </div>
    </Modal>
  );
}

export function ScheduleGroupModal({
  open,
  group,
  onClose,
  onSubmit,
  errorMessage,
}: GroupActionProps & {
  group?: PostGroup;
  onSubmit: (payload: {
    startDate: string;
    time: string;
    intervalDays: number;
    timezone?: string;
    includeDraftsOnly?: boolean;
    overwriteExistingScheduled?: boolean;
    includeFailed?: boolean;
  }) => Promise<void>;
}) {
  const { t } = useI18n();
  const localDate = new Date();
  localDate.setDate(localDate.getDate() + 1);
  const [startDate, setStartDate] = useState(
    localDate.toISOString().slice(0, 10),
  );
  const [time, setTime] = useState("10:00");
  const [intervalDays, setIntervalDays] = useState(1);
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
  const [overwrite, setOverwrite] = useState(false);
  const [includeDraftsOnly, setIncludeDraftsOnly] = useState(false);
  const [includeFailed, setIncludeFailed] = useState(true);
  const action = useModalAction();
  const preview = useMemo(
    () =>
      (group?.posts || [])
        .filter((post) => {
          if (post.status === "DRAFT") return true;
          if (includeDraftsOnly) return false;
          if (post.status === "FAILED") return includeFailed;
          if (post.status === "SCHEDULED") return overwrite;
          return false;
        })
        .map((post, index) => {
          const date =
            localDateTimeInputToDate(startDate, time) ?? new Date(NaN);
          date.setDate(date.getDate() + index * intervalDays);
          return { post, date };
        }),
    [
      group?.posts,
      startDate,
      time,
      intervalDays,
      includeDraftsOnly,
      includeFailed,
      overwrite,
    ],
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("telegram.posts.groups.schedule")}
      loading={action.pending}
      footer={
        <GroupModalFooter
          onClose={onClose}
          pending={action.pending}
          disabled={!startDate || !time || intervalDays < 1}
          confirmLabel={t("telegram.posts.groups.schedule")}
          onConfirm={() =>
            void runGroupAction(action, onClose, errorMessage, () =>
              onSubmit({
                startDate,
                time,
                intervalDays,
                timezone,
                overwriteExistingScheduled: overwrite,
                includeDraftsOnly,
                includeFailed,
              }),
            )
          }
        />
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label={t("telegram.posts.groups.startDate")} required>
            <DateInput
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </FormField>
          <FormField label={t("telegram.posts.groups.time")} required>
            <TimeInput
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </FormField>
          <FormField label={t("telegram.posts.groups.intervalDays")} required>
            <Input
              type="number"
              min={1}
              value={intervalDays}
              onChange={(event) =>
                setIntervalDays(Math.max(1, Number(event.target.value)))
              }
            />
          </FormField>
        </div>
        <FormField label={t("telegram.posts.groups.timezone")}>
          <Input
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
          />
        </FormField>
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(event) => setOverwrite(event.target.checked)}
            />
            {t("telegram.posts.groups.overwriteScheduled")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeDraftsOnly}
              onChange={(event) => setIncludeDraftsOnly(event.target.checked)}
            />
            {t("telegram.posts.groups.draftsOnly")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeFailed}
              onChange={(event) => setIncludeFailed(event.target.checked)}
            />
            {t("telegram.posts.groups.includeFailed")}
          </label>
        </div>
        {preview.length ? (
          <div className="max-h-44 space-y-1 overflow-auto rounded-lg border border-neutral-800 p-2">
            {preview.map(({ post, date }) => (
              <div
                key={post.id}
                className="flex justify-between gap-3 text-xs text-neutral-300"
              >
                <span className="truncate">{post.title}</span>
                <span className="shrink-0">{date.toLocaleString()}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export function ResetGroupDraftsModal({
  open,
  onClose,
  onSubmit,
  errorMessage,
}: GroupActionProps & { onSubmit: () => Promise<void> }) {
  const { t } = useI18n();
  const action = useModalAction();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("telegram.posts.groups.makeDraftsTitle")}
      loading={action.pending}
      footer={
        <GroupModalFooter
          onClose={onClose}
          pending={action.pending}
          confirmLabel={t("telegram.posts.groups.makeAllDrafts")}
          onConfirm={() =>
            void runGroupAction(action, onClose, errorMessage, onSubmit)
          }
        />
      }
    >
      <p className="text-sm text-neutral-300">
        {t("telegram.posts.groups.scheduledDraftDescription")}
      </p>
    </Modal>
  );
}
