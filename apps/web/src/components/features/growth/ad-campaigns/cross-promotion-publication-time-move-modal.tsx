"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CrossPromotionPlan,
  CrossPromotionPublicationChannelMove,
} from "@telegram-system/shared";
import { Button, FormField, Modal } from "@/components/ui/primitives";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { formatDateTime } from "@/lib/date-format";
import { crossPromotionPlanKeys, crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { channelLocalDateKey, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { apiErrorMessage } from "@/lib/http/api-client";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import {
  localTimeExists,
  movablePublications,
  publicationMoveProblems,
  publicationMoveTargetError,
} from "./cross-promotion-publication-time-move";

type MoveBody = { message?: string; channels?: CrossPromotionPublicationChannelMove[] };

/** Mounted per plan (keyed), so its fields start fresh for every plan. */
export function CrossPromotionPublicationTimeMoveModal({
  plan,
  onClose,
}: {
  plan: CrossPromotionPlan | null;
  onClose: () => void;
}) {
  return plan ? <MoveModalBody key={plan.id} plan={plan} onClose={onClose} /> : null;
}

function MoveModalBody({
  plan,
  onClose,
}: {
  plan: CrossPromotionPlan;
  onClose: () => void;
}) {
  const timezone = useWorkspaceTimezone();
  const qc = useQueryClient();
  const [openedAt] = useState(() => Date.now());
  const publications = useMemo(() => movablePublications(plan, openedAt), [plan, openedAt]);
  const [publicationId, setPublicationId] = useState("");
  const [date, setDate] = useState(() => {
    const first = publications[0];
    return first ? channelLocalDateKey(first.from, timezone) : "";
  });
  const [time, setTime] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [requested, setRequested] = useState(false);
  const selected = publications.find(({ id }) => id === publicationId) ?? publications[0];

  const target = date && time ? zonedDateTimeToUtc(date, time, timezone) : null;
  const validTarget = target && !Number.isNaN(target.getTime()) ? target : null;
  const targetError = !selected
    ? "Nothing to move."
    : validTarget && !localTimeExists(validTarget, time, timezone)
      ? "This local time does not exist (clocks change). Choose another."
      : publicationMoveTargetError(selected.from, validTarget, openedAt);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: crossPromotionPlanKeys.combined });
    void qc.invalidateQueries({ queryKey: telegramPublicationScheduleKeys.calendarRoot() });
  };

  const move = useMutation({
    mutationFn: () =>
      crossPromotionPlansApi.movePublicationTimes(plan.id, selected!.id, {
        from: selected!.from,
        to: target!.toISOString(),
      }),
    onSuccess: ({ channels }) => {
      const { pending } = publicationMoveProblems(channels);
      refresh();
      if (pending.length) {
        // The snapshot's `from` is stale now: do not offer another request.
        setRequested(true);
        setNote("Telegram has not confirmed every channel yet. The time updates itself when it does.");
        return;
      }
      onClose();
    },
    onError: (error) => {
      const body = (error as { response?: { data?: MoveBody } }).response?.data;
      const { refused, pending } = publicationMoveProblems(body?.channels ?? []);
      setNote(
        refused.length
          ? `Telegram refused the move: ${refused.map(({ error: why }) => why ?? "no reason given").join("; ")}${pending.length ? `. ${pending.length} channel(s) are still moving.` : ""}`
          : (body?.message ?? apiErrorMessage(error)),
      );
      if (body?.channels?.length) setRequested(true);
      refresh();
    },
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      loading={move.isPending}
      title="Move publication time"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={move.isPending} onClick={onClose}>Close</Button>
          <Button
            type="button"
            loading={move.isPending}
            disabled={Boolean(targetError) || requested}
            onClick={() => { setNote(null); move.mutate(); }}
          >
            Move
          </Button>
        </div>
      }
    >
      {selected ? (
        <div className="space-y-3">
          {publications.length > 1 ? (
            <FormField label="Publication">
              <select
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-2 text-sm"
                value={selected.id}
                onChange={(event) => {
                  const next = publications.find(({ id }) => id === event.target.value);
                  setPublicationId(event.target.value);
                  setDate(next ? channelLocalDateKey(next.from, timezone) : "");
                  setTime("");
                }}
              >
                {publications.map(({ id, from }, index) => (
                  <option key={id} value={id}>
                    {`Publication ${index + 1} · ${formatDateTime(from, undefined, timezone)}`}
                  </option>
                ))}
              </select>
            </FormField>
          ) : (
            <p className="text-sm text-neutral-300">
              Now: {formatDateTime(selected.from, undefined, timezone)}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <FormField label="New date">
              <DateInput value={date} onChange={(event) => setDate(event.target.value)} />
            </FormField>
            <FormField label="New time">
              <TimeInput value={time} onChange={(event) => setTime(event.target.value)} />
            </FormField>
          </div>
          {time && targetError ? <p className="text-xs text-rose-300">{targetError}</p> : null}
          {note ? <p role="alert" className="text-xs text-amber-200">{note}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-neutral-300">
          No publication can be moved: each must be more than ten minutes away.
        </p>
      )}
    </Modal>
  );
}
