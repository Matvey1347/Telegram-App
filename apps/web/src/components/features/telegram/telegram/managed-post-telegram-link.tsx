"use client";


import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Pencil,
} from "lucide-react";
import {
  Button,
  Input,
  Modal,
  TooltipBubble,
} from "@/components/ui/primitives";
import { telegramChannelsApi, type TelegramManagedPost } from "@/lib/api";
import { telegramPostKeys } from "@/lib/query-keys";
import {
  invalidateManagedPostScheduleReads,
  reconcileManagedPost,
} from "./managed-post-cache";
import { usePostsAccess } from "./use-posts-access";
import { useAppToast } from "@/providers/toast-provider";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n, type TranslationFunction } from "@/providers/i18n-provider";
import { safeApiErrorMessage } from "@/i18n/error-localization";

type IdentityTone = "normal" | "warning" | "error";
type ManagedPostIdentityPresentation = {
  status: TelegramManagedPost["status"];
  telegramIdVerificationStatus: TelegramManagedPost["telegramIdVerificationStatus"];
  telegramLinkSource: TelegramManagedPost["telegramLinkSource"];
  telegramRemoteStatus: string;
  lastError?: string | null;
};

export function managedPostTelegramIdentityTone(
  post: ManagedPostIdentityPresentation,
): IdentityTone {
  if (post.telegramRemoteStatus === "AUTO_DELETED") return "normal";
  if (
    post.telegramIdVerificationStatus === "MISSING" ||
    post.telegramRemoteStatus === "BROKEN" ||
    post.telegramRemoteStatus === "MISSING"
  ) {
    return "error";
  }
  if (post.status === "SCHEDULED") return "normal";
  if (
    post.status === "PUBLISHED" &&
    (post.telegramIdVerificationStatus === "MISMATCH" ||
      post.telegramIdVerificationStatus === "UNVERIFIED")
  ) {
    return "warning";
  }
  return "normal";
}

export function managedPostPublishedTelegramUrl(
  post: Pick<TelegramManagedPost, "status" | "telegramMessageUrls"> &
    Partial<Pick<TelegramManagedPost, "telegramRemoteStatus">>,
) {
  if (
    post.status !== "PUBLISHED" ||
    post.telegramRemoteStatus === "AUTO_DELETED"
  ) return null;
  return post.telegramMessageUrls[0] ?? null;
}

export function ManagedPostTelegramIdentityIndicator({
  post,
  className = "",
}: {
  post: ManagedPostIdentityPresentation;
  className?: string;
}) {
  const { t } = useI18n();
  const tone = managedPostTelegramIdentityTone(post);
  if (tone === "normal") return null;

  const missing = tone === "error";
  const label = missing
    ? t("telegram.posts.telegramLink.notFound")
    : post.telegramIdVerificationStatus === "MISMATCH"
      ? t("telegram.posts.telegramLink.idMismatch")
      : t("telegram.posts.telegramLink.notVerified");

  return (
    <AlertTriangle
      size={13}
      className={`shrink-0 ${missing ? "text-red-400" : "text-amber-400"} ${className}`}
      aria-label={label}
    />
  );
}

function verificationDescription(t: TranslationFunction, post: TelegramManagedPost) {
  if (post.telegramRemoteStatus === "AUTO_DELETED") {
    return t("telegram.posts.telegramLink.autoDeletedDescription");
  }
  switch (post.telegramIdVerificationStatus) {
    case "VERIFIED":
      return t("telegram.posts.telegramLink.verifiedDescription");
    case "MISMATCH":
      return t("telegram.posts.telegramLink.mismatchDescription");
    case "MISSING":
      return t("telegram.posts.telegramLink.missingDescription");
    default:
      return post.telegramLinkSource === "MANUAL"
        ? t("telegram.posts.telegramLink.manualDescription")
        : t("telegram.posts.telegramLink.unverifiedDescription");
  }
}

export function ManagedPostTelegramLink({
  channelId,
  post,
  canManage,
  onPostUpdated,
}: {
  channelId: string;
  post: TelegramManagedPost;
  canManage: boolean;
  onPostUpdated?: (post: TelegramManagedPost) => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const { locale, t } = useI18n();
  const { edit } = usePostsAccess();
  const [open, setOpen] = useState(false);
  const [telegramUrl, setTelegramUrl] = useState(
    post.telegramMessageUrls[0] ?? "",
  );
  const action = useModalAction();
  const busy = action.pending;
  const [activeKind, setActiveKind] = useState<"save" | "verify" | "absent" | null>(null);
  const savingNow = busy && activeKind === "save";
  const verifyingNow = busy && activeKind === "verify";
  const confirmingNow = busy && activeKind === "absent";
  const publishedUrl = managedPostPublishedTelegramUrl(post);
  const tone = managedPostTelegramIdentityTone(post);
  const storedUrl = post.telegramMessageUrls[0] ?? "";
  const hasUnsavedUrl = telegramUrl.trim() !== storedUrl;
  // Without a link the check asks Telegram about an unfinished scheduling.
  const checksQueue = !storedUrl && post.status !== "PUBLISHED";
  // Whether the automatic checks gave up is the server's answer: the text of
  // the last error also changes with every attempt to publish by hand.
  const mayBeUnconfirmed =
    !storedUrl && (post.status === "FAILED" || post.status === "DRAFT");
  // A draft shows nothing of an earlier send: only the server knows of it.
  const draftMayHideSend = edit && !canManage && mayBeUnconfirmed && post.status === "DRAFT";
  const sendCheck = useQuery({
    queryKey: telegramPostKeys.managedSendCheck(channelId, post.id),
    queryFn: () => telegramChannelsApi.managedPostSendCheck(channelId, post.id),
    enabled: draftMayHideSend || (open && canManage && mayBeUnconfirmed),
    // Never another post's answer, nor an old one after a confirmation.
    staleTime: 0,
    placeholderData: undefined,
    gcTime: 0,
  });
  const checksStopped = mayBeUnconfirmed && sendCheck.data?.checksStopped === true;
  const isLocalSchedule =
    post.status === "SCHEDULED" && post.scheduleMode === "LOCAL";
  const scheduledStatusLabel = isLocalSchedule
    ? t("telegram.posts.telegramLink.scheduledSystem")
    : t("telegram.posts.telegramLink.scheduledTelegram");
  const scheduledStatusDescription = isLocalSchedule
    ? t("telegram.posts.telegramLink.systemScheduleDescription")
    : t("telegram.posts.telegramLink.scheduleDescription");

  const openModal = () => {
    setTelegramUrl(storedUrl);
    action.reset();
    setOpen(true);
  };

  const applyPost = async (updated: TelegramManagedPost) => {
    reconcileManagedPost(queryClient, channelId, updated);
    await Promise.all([
      invalidateManagedPostScheduleReads(queryClient, channelId),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.linkTargets(channelId),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedHistory(channelId, updated.id),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.managedSendCheck(channelId, updated.id),
      }),
      queryClient.invalidateQueries({
        queryKey: telegramPostKeys.postGroups(channelId),
      }),
    ]);
    setTelegramUrl(updated.telegramMessageUrls[0] ?? "");
    onPostUpdated?.(updated);
  };

  const save = async () => {
    setActiveKind("save");
    const result = await action.run(
      async () => {
        const updated = await telegramChannelsApi.setManagedPostTelegramUrl(
          channelId,
          post.id,
          telegramUrl.trim(),
        );
        await applyPost(updated);
        return updated;
      },
      {
        errorMessage: (saveError) =>
          safeApiErrorMessage(saveError, locale, t, t("telegram.posts.telegramLink.saveError")),
        successMessage: (updated) =>
          updated.telegramMessageUrls.length
            ? t("telegram.posts.telegramLink.saved")
            : t("telegram.posts.telegramLink.removed"),
      },
    );
    if (result.status === "success") setOpen(false);
  };

  const confirmAbsent = async () => {
    setActiveKind("absent");
    const result = await action.run(
      async () =>
        applyPost(
          await telegramChannelsApi.confirmManagedPostNotPublished(
            channelId,
            post.id,
          ),
        ),
      {
        errorMessage: (confirmError) =>
          safeApiErrorMessage(confirmError, locale, t, t("telegram.posts.telegramLink.absentError")),
        successMessage: () => t("telegram.posts.telegramLink.absentConfirmed"),
      },
    );
    if (result.status === "success") setOpen(false);
  };

  const verify = async () => {
    setActiveKind("verify");
    const result = await action.run(
      async () => {
        const updated = await telegramChannelsApi.verifyManagedPostTelegramId(
          channelId,
          post.id,
        );
        await applyPost(updated);
        return updated;
      },
      {
        errorMessage: (verifyError) =>
          safeApiErrorMessage(verifyError, locale, t, t("telegram.posts.telegramLink.verifyError")),
      },
    );
    if (result.status !== "success") return;
    const updated = result.value;
    if (updated.scheduleAdmissionReleased) {
      pushToast(t("telegram.posts.telegramLink.queueChecked"), "info", 7000);
      return;
    }
    pushToast(
      updated.telegramIdVerificationStatus === "VERIFIED"
        ? t("telegram.posts.telegramLink.verified")
        : verificationDescription(t, updated),
      updated.telegramIdVerificationStatus === "MISSING" ? "error" : "info",
      7000,
    );
  };

  if (post.telegramRemoteStatus === "AUTO_DELETED") {
    return (
      <span className="group relative inline-flex">
        <span className="inline-flex h-8 items-center gap-1.5 rounded-md border border-emerald-800/70 bg-emerald-950/20 px-2.5 text-xs font-medium text-emerald-200">
          <CheckCircle2 size={13} />
          {t("telegram.posts.telegramLink.autoDeleted")}
        </span>
        <TooltipBubble
          side="top"
          align="center"
          className="max-w-72 px-2.5 py-1.5 text-neutral-200 opacity-0 transition-opacity group-hover:opacity-100"
        >
          {t("telegram.posts.telegramLink.autoDeletedDescription")}
        </TooltipBubble>
      </span>
    );
  }

  if (!canManage && !(draftMayHideSend && sendCheck.data?.unconfirmed)) return null;

  const buttonClasses =
    tone === "error"
      ? "border-red-700 bg-red-950/20 text-red-200 hover:border-red-600 hover:bg-red-950/35"
      : tone === "warning"
        ? "border-amber-700 bg-amber-950/20 text-amber-200 hover:border-amber-600 hover:bg-amber-950/35"
        : "border-neutral-700 text-blue-300 hover:border-blue-600 hover:bg-blue-950/30 hover:text-blue-200";

  return (
    <>
      <span className="relative inline-flex items-center gap-1 group">
        {post.status === "SCHEDULED" ? (
          <button
            type="button"
            onClick={openModal}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
              tone === "error"
                ? "border-red-700 bg-red-950/20 text-red-200 hover:border-red-600 hover:bg-red-950/35"
                : "border-neutral-700 text-neutral-300 hover:border-neutral-600 hover:bg-neutral-900"
            }`}
          >
            {tone === "error" ? (
              <AlertTriangle size={13} />
            ) : (
              <Clock3 size={13} />
            )}
            {scheduledStatusLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              publishedUrl
                ? window.open(publishedUrl, "_blank", "noopener,noreferrer")
                : openModal()
            }
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${buttonClasses}`}
          >
            {tone === "error" || tone === "warning" ? (
              <AlertTriangle size={13} />
            ) : post.telegramIdVerificationStatus === "VERIFIED" ? (
              <CheckCircle2 size={13} />
            ) : (
              <ExternalLink size={13} />
            )}
            {t("telegram.posts.telegramLink.open")}
          </button>
        )}
        <button
          type="button"
          onClick={openModal}
          aria-label={
            post.status === "SCHEDULED"
              ? t("telegram.posts.telegramLink.viewSchedule")
              : t("telegram.posts.telegramLink.setOrVerify")
          }
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-neutral-700 text-neutral-400 transition hover:border-blue-600 hover:bg-blue-950/30 hover:text-blue-200"
        >
          <Pencil size={13} />
        </button>
        <TooltipBubble
          side="top"
          align="center"
          className="max-w-72 px-2.5 py-1.5 text-neutral-200 opacity-0 transition-opacity group-hover:opacity-100"
        >
          {post.status === "SCHEDULED"
            ? scheduledStatusDescription
            : verificationDescription(t, post)}
        </TooltipBubble>
      </span>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        loading={busy}
        title={
          post.status === "SCHEDULED"
            ? isLocalSchedule
              ? t("telegram.posts.telegramLink.deliveryTitle")
              : t("telegram.posts.telegramLink.scheduleTitle")
            : storedUrl
              ? t("telegram.posts.telegramLink.linkTitle")
              : t("telegram.posts.telegramLink.setTitle")
        }
        footer={
          post.status === "SCHEDULED" ? (
            <div className="flex justify-end">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setOpen(false)}
              >
                {t("common.close")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              {checksStopped ? (
                <Button
                  variant="secondary"
                  type="button"
                  loading={confirmingNow}
                  disabled={hasUnsavedUrl}
                  onClick={() => void confirmAbsent()}
                >
                  {t("telegram.posts.telegramLink.absent")}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                type="button"
                loading={verifyingNow}
                disabled={hasUnsavedUrl || (!storedUrl && !checksQueue)}
                onClick={() => void verify()}
              >
                {verifyingNow
                  ? t("telegram.posts.telegramLink.checking")
                  : t(
                      checksQueue
                        ? "telegram.posts.telegramLink.checkQueue"
                        : "telegram.posts.telegramLink.check",
                    )}
              </Button>
              <Button
                type="button"
                loading={savingNow}
                onClick={() => void save()}
              >
                {telegramUrl.trim()
                  ? t("telegram.posts.telegramLink.save")
                  : t("telegram.posts.telegramLink.remove")}
              </Button>
            </div>
          )
        }
      >
        {post.status === "SCHEDULED" ? (
          <div className="space-y-3">
            <div
              className={`rounded-lg border px-3 py-2 text-sm ${
                tone === "error"
                  ? "border-red-800/70 bg-red-950/20 text-red-100"
                  : "border-neutral-700 bg-neutral-900 text-neutral-300"
              }`}
            >
              <p className="font-medium text-white">{scheduledStatusLabel}</p>
              <p className="mt-0.5 text-xs">
                {tone === "error"
                  ? t("telegram.posts.telegramLink.scheduleError")
                  : scheduledStatusDescription}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-neutral-300">
              {t("telegram.posts.telegramLink.pasteHint")}
            </p>
            <Input
              type="url"
              aria-label={t("telegram.posts.telegramLink.linkTitle")}
              value={telegramUrl}
              onChange={(event) => setTelegramUrl(event.target.value)}
              placeholder="https://t.me/c/123456/789"
              autoFocus
            />
            <div
              className={`rounded-lg border px-3 py-2 text-sm ${
                tone === "error"
                  ? "border-red-800/70 bg-red-950/20 text-red-100"
                  : tone === "warning"
                    ? "border-amber-800/70 bg-amber-950/20 text-amber-100"
                    : "border-neutral-800 bg-neutral-950/40 text-neutral-300"
              }`}
            >
              {checksStopped
                ? t("telegram.posts.telegramLink.checksStoppedDescription")
                : verificationDescription(t, post)}
            </div>
            {hasUnsavedUrl ? (
              <p className="text-xs text-amber-300">
                {t("telegram.posts.telegramLink.saveBeforeCheck")}
              </p>
            ) : null}
          </div>
        )}
      </Modal>
    </>
  );
}
