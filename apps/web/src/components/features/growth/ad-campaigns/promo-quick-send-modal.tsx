"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { promosApi, telegramSystemBotApi, type Promo } from "@/lib/api";
import { telegramSystemBotKeys } from "@/lib/query-keys";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, FormError, Modal } from "@/components/ui/primitives";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { hasPromoPostContent, postFromPromo } from "./promo-form-model";
import { renderPromoInviteLink } from "./promo-invite-template";

export function PromoQuickSendModal({
  promo,
  onClose,
  draft = false,
}: {
  promo: Promo;
  draft?: boolean;
  onClose: () => void;
}) {
  // Promo cards contain a compact list read model, not the post itself.
  const detail = useQuery({
    queryKey: ["promos", "detail", promo.id],
    queryFn: () => promosApi.get(promo.id),
    enabled: !draft,
  });
  const currentPromo = draft ? promo : detail.data;
  const connection = useQuery({
    queryKey: telegramSystemBotKeys.connection(),
    queryFn: telegramSystemBotApi.connection,
    staleTime: 30_000,
  });
  const post = postFromPromo(currentPromo);
  // Promos saved before invite links were removed may still carry a
  // `{{invite_link}}` placeholder; their old saved link fills it.
  const sendPost = currentPromo?.defaultInviteLink?.url
    ? renderPromoInviteLink(post, currentPromo.defaultInviteLink.url)
    : post;
  const flow = useTelegramSystemBotPostFlow({
    mode: "single",
    recoveryKey: "promo-quick-send",
    workspaceId: connection.data?.currentWorkspaceId,
    botUsername: connection.data?.botUsername,
    previewDraft: currentPromo
      ? {
          title: currentPromo.title,
          ...sendPost,
          plainText: sendPost.plainText ?? undefined,
          formattedHtml: sendPost.formattedHtml ?? undefined,
        }
      : null,
    errorCopy: { preview: "Could not send the promo to the system bot." },
  });
  const sent = flow.sendStatus === "done";
  useEffect(() => {
    if (sent) onClose();
  }, [sent, onClose]);
  const canSend = Boolean(
    currentPromo &&
    connection.data?.connected &&
    hasPromoPostContent(post) &&
    flow.sendStatus !== "working",
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Send promo to bot"
      titleIcon={featureModalIcon("promo")}
      size="sm"
      loading={flow.sendStatus === "working"}
    >
      <div className="min-w-0 space-y-4">
        <div className="flex max-h-32 min-w-0 items-center gap-2 overflow-y-auto rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 text-sm leading-5 text-neutral-300">
          {(currentPromo?.iconPresentation ?? promo.iconPresentation) ? (
            <IconAvatar
              icon={currentPromo?.iconPresentation ?? promo.iconPresentation}
              label={currentPromo?.title ?? promo.title}
              size="xs"
              bordered={false}
              className="shrink-0 !bg-transparent"
            />
          ) : null}
          <p className="min-w-0 break-words">
            {currentPromo?.title ?? promo.title}
          </p>
        </div>
        {detail.isLoading ? (
          <p className="text-xs text-neutral-400">Loading promo post…</p>
        ) : null}
        {detail.isError ? (
          <FormError message="Could not load the promo post." />
        ) : null}
        {connection.isError ? (
          <FormError message="Could not check the system bot connection." />
        ) : !connection.isLoading && !connection.data?.connected ? (
          <p className="text-xs text-amber-300">
            Connect the workspace system bot to send this promo.
          </p>
        ) : null}
        {currentPromo && !hasPromoPostContent(post) ? (
          <p className="text-xs text-amber-300">
            Add promo post content before sending it.
          </p>
        ) : null}
        {flow.error ? <FormError message={flow.error} /> : null}
        <div className="grid gap-2 sm:flex sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="w-full sm:w-auto"
            disabled={!canSend}
            loading={flow.sendStatus === "working"}
            onClick={() => void flow.send()}
          >
            <Send size={15} />
            Send to bot
          </Button>
        </div>
      </div>
    </Modal>
  );
}
