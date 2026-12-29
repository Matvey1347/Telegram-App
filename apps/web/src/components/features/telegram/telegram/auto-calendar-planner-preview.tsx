"use client";

import type {
  ResolvedEmoji,
  TelegramPostPlannerPreviewResult,
} from "@telegram-system/shared";
import {
  CalendarCheck2,
  ExternalLink,
  LoaderCircle,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button, CustomSelect } from "@/components/ui/primitives";
import { useI18n } from "@/providers/i18n-provider";

type PlannerPostOption = {
  id: string;
  title: string;
  iconPresentation?: ResolvedEmoji | null;
};

export function AutoCalendarPlannerPreview({
  preview,
  busy,
  rerollingDate,
  onRerollDay,
  onScheduleAll,
  availablePosts,
  onRemoveAssignment,
  onReplaceAssignmentPost,
  onOpenPostInNewTab,
}: {
  preview: TelegramPostPlannerPreviewResult;
  busy: boolean;
  rerollingDate: string | null;
  onRerollDay?: (date: string) => void;
  onScheduleAll: () => void;
  availablePosts?: PlannerPostOption[];
  onRemoveAssignment?: (postId: string, scheduledAt: string) => void;
  onReplaceAssignmentPost?: (
    currentPostId: string,
    scheduledAt: string,
    nextPostId: string,
  ) => void;
  onOpenPostInNewTab?: (postId: string) => void;
}) {
  const { locale, t } = useI18n();
  const scheduleLabel = (value: string) =>
    new Date(value).toLocaleString(locale === "ru" ? "ru-RU" : "en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const assignmentsByDate = new Map<string, typeof preview.assignments>();
  for (const assignment of preview.assignments) {
    assignmentsByDate.set(assignment.date, [
      ...(assignmentsByDate.get(assignment.date) ?? []),
      assignment,
    ]);
  }

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-blue-900/60 bg-blue-950/10 p-3">
      <div>
        <h4 className="text-sm font-semibold text-white">
          {t("telegram.posts.support.planPreview")}
        </h4>
        <p className="mt-0.5 text-xs text-neutral-400">
          {t("telegram.posts.support.planNotScheduled")}
        </p>
      </div>

      <div className="grid gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3">
          <div className="text-neutral-500">
            {t("telegram.posts.support.selectedPosts")}
          </div>
          <div className="mt-1 text-xl font-semibold text-white">
            {preview.summary.plannedPosts}
          </div>
        </div>
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3">
          <div className="text-neutral-500">
            {t("telegram.posts.support.availableTimes")}
          </div>
          <div className="mt-1 text-xl font-semibold text-white">
            {preview.summary.availableSlots}
          </div>
        </div>
        <div className="rounded-lg border border-neutral-800 bg-neutral-950 p-3">
          <div className="text-neutral-500">
            {t("telegram.posts.support.openTimes")}
          </div>
          <div className="mt-1 text-xl font-semibold text-amber-200">
            {preview.summary.unfilledSlots}
          </div>
        </div>
      </div>

      {[...assignmentsByDate.entries()].map(([date, assignments]) => (
        <section
          key={date}
          className="overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950/70"
        >
          <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-3 py-2">
            <div>
              <div className="text-sm font-medium text-white">
                {new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
                  weekday: "long",
                  day: "numeric",
                  month: "short",
                })}
              </div>
              <div className="text-xs text-neutral-500">
                {t("telegram.posts.support.postsCount", {
                  count: assignments.length,
                })}
              </div>
            </div>
            {onRerollDay ? (
              <Button
                type="button"
                variant="secondary"
                className="h-8 px-2.5 text-xs"
                disabled={busy}
                onClick={() => onRerollDay(date)}
              >
                <span className="inline-flex items-center gap-1.5">
                  {rerollingDate === date ? (
                    <LoaderCircle size={13} className="animate-spin" />
                  ) : (
                    <RotateCcw size={13} />
                  )}
                  {t("telegram.posts.support.rerollDay")}
                </span>
              </Button>
            ) : null}
          </div>
          <div className="divide-y divide-neutral-800">
            {assignments.map((assignment) => (
              <div
                key={`${assignment.postId}:${assignment.scheduledAt}`}
                className="flex items-start justify-between gap-3 px-3 py-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  {availablePosts && onReplaceAssignmentPost ? (
                    <CustomSelect
                      frameLabel={t("newSale.post")}
                      value={assignment.postId}
                      onChange={(nextPostId) =>
                        onReplaceAssignmentPost(
                          assignment.postId,
                          assignment.scheduledAt,
                          nextPostId,
                        )
                      }
                      options={availablePosts.map((post) => ({
                        value: post.id,
                        label: post.title,
                        iconUrl:
                          post.iconPresentation?.type === "image"
                            ? post.iconPresentation.url
                            : undefined,
                        iconEmoji:
                          post.iconPresentation?.type === "unicode"
                            ? post.iconPresentation.value
                            : post.iconPresentation
                              ? undefined
                              : "📝",
                      }))}
                    />
                  ) : (
                    <span className="block truncate text-neutral-200">
                      {assignment.title}
                    </span>
                  )}
                  {assignment.currentScheduledAt ? (
                    <p className="mt-1 text-xs text-blue-300">
                      {assignment.currentScheduledAt === assignment.scheduledAt
                        ? t("telegram.posts.support.scheduleUnchanged", {
                            time: scheduleLabel(assignment.scheduledAt),
                          })
                        : t("telegram.posts.support.scheduleChanges", {
                            from: scheduleLabel(assignment.currentScheduledAt),
                            to: scheduleLabel(assignment.scheduledAt),
                          })}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-neutral-500">
                      {t("telegram.posts.support.scheduleNew", {
                        time: scheduleLabel(assignment.scheduledAt),
                      })}
                    </p>
                  )}
                </div>
                {onOpenPostInNewTab ? (
                  <button
                    type="button"
                    aria-label={t("telegram.posts.support.openNamed", {
                      title: assignment.title,
                    })}
                    title={t("telegram.posts.support.openNewTab")}
                    onClick={() => onOpenPostInNewTab(assignment.postId)}
                    className="shrink-0 rounded-md p-1.5 text-blue-300 hover:bg-blue-950/50 hover:text-blue-200"
                  >
                    <ExternalLink size={14} />
                  </button>
                ) : null}
                <span className="shrink-0 tabular-nums text-neutral-400">
                  {new Date(assignment.scheduledAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                {onRemoveAssignment ? (
                  <button
                    type="button"
                    aria-label={t("telegram.posts.support.removeNamed", {
                      title: assignment.title,
                    })}
                    onClick={() =>
                      onRemoveAssignment(
                        assignment.postId,
                        assignment.scheduledAt,
                      )
                    }
                    className="shrink-0 rounded-md p-1.5 text-rose-300 hover:bg-rose-950/50"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ))}

      {!preview.assignments.length ? (
        <div className="rounded-lg border border-dashed border-neutral-800 px-3 py-4 text-sm text-neutral-500">
          {t("telegram.posts.support.noMatchingDrafts")}
        </div>
      ) : null}

      <div className="flex justify-end border-t border-neutral-800 pt-3">
        <Button
          type="button"
          onClick={onScheduleAll}
          disabled={busy || !preview.assignments.length}
        >
          <span className="inline-flex items-center gap-2">
            {busy && !rerollingDate ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <CalendarCheck2 size={15} />
            )}
            {t("telegram.posts.support.scheduleAll", {
              count: preview.assignments.length,
            })}
          </span>
        </Button>
      </div>
    </div>
  );
}
