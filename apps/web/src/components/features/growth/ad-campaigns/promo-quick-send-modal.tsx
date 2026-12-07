"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import {
  promosApi,
  telegramSystemBotApi,
  type Promo,
  type TelegramInviteLinkOption,
} from "@/lib/api";
import { telegramSystemBotKeys } from "@/lib/query-keys";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { TelegramInviteLinkSelect } from "@/components/features/telegram/telegram/telegram-invite-link-select";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import {
  Button,
  FormError,
  FormField,
  Modal,
} from "@/components/ui/primitives";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { hasPromoPostContent, postFromPromo } from "./promo-form-model";
import {
  promoContainsInviteToken,
  replacePromoInviteLinksWithToken,
  renderPromoInviteLink,
} from "./promo-invite-template";

export function PromoQuickSendModal({
  promo,
  onClose,
  draft = false,
}: {
  promo: Promo;
  draft?: boolean;
  onClose: () => void;
}) {
  const [inviteLinkId, setInviteLinkId] = useState("");
  const [inviteLinkMode, setInviteLinkMode] = useState<"existing" | "create">(
    "existing",
  );
  const [inviteLinkSearch, setInviteLinkSearch] = useState("");
  const [createdInviteLink, setCreatedInviteLink] =
    useState<TelegramInviteLinkOption | null>(null);
  // Promo cards contain a compact list read model, not the post or saved link.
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
  const inviteOptions = useTelegramInviteLinkOptions({
    channelId: currentPromo?.telegramChannelId,
    selectedId: inviteLinkId,
    // The create endpoint already returns the persisted, display-ready link.
    // Seeding it prevents the selector from issuing a second initial-link
    // request before it can render the user's newly created link.
    seedLinks: createdInviteLink ? [createdInviteLink] : [],
    enabled: Boolean(currentPromo),
    search: inviteLinkSearch,
    searchMinimumLength: 2,
  });
  const registerLink = useRegisterTelegramInviteLink({
    channelId: currentPromo?.telegramChannelId ?? promo.telegramChannelId,
    onRegistered: (link) => setInviteLinkId(link.id),
  });
  const preferredLinkId = inviteLinkId;
  const selectedLinkWasJustCreated = createdInviteLink?.id === preferredLinkId;
  const resolvingLink =
    (!draft && detail.isLoading) ||
    Boolean(
      currentPromo &&
      inviteOptions.initialLoading &&
      !selectedLinkWasJustCreated,
    );
  const selectedLink = resolvingLink
    ? undefined
    : inviteOptions.links.find(
        (link) =>
          link.id === (preferredLinkId || inviteOptions.initialLink?.id),
      );
  const post = postFromPromo(currentPromo);
  const reusablePost = currentPromo?.defaultInviteLink?.url
    ? replacePromoInviteLinksWithToken(post, [
        currentPromo.defaultInviteLink.url,
      ])
    : post;
  const renderedPost = selectedLink?.url
    ? renderPromoInviteLink(reusablePost, selectedLink.url)
    : reusablePost;
  const flow = useTelegramSystemBotPostFlow({
    mode: "single",
    recoveryKey: "promo-quick-send",
    workspaceId: connection.data?.currentWorkspaceId,
    botUsername: connection.data?.botUsername,
    previewDraft: selectedLink?.url
      ? {
          title: currentPromo?.title ?? promo.title,
          ...renderedPost,
          plainText: renderedPost.plainText ?? undefined,
          formattedHtml: renderedPost.formattedHtml ?? undefined,
        }
      : null,
    errorCopy: { preview: "Could not send the promo to the system bot." },
  });
  const canSend = Boolean(
    currentPromo &&
    connection.data?.connected &&
    selectedLink?.url &&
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
    >
      <div className="min-w-0 space-y-4">
        <div className="flex max-h-32 min-w-0 items-start gap-2 overflow-y-auto rounded-lg border border-neutral-800 bg-neutral-950/50 p-3 text-sm leading-5 text-neutral-300">
          {(currentPromo?.iconPresentation ?? promo.iconPresentation) ? (
            <IconAvatar
              icon={currentPromo?.iconPresentation ?? promo.iconPresentation}
              label={currentPromo?.title ?? promo.title}
              size="xs"
              bordered={false}
              className="mt-0.5 shrink-0 !bg-transparent"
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
        {inviteLinkMode === "existing" ? (
          <>
            <FormField label="Invite link" required>
              <TelegramInviteLinkSelect
                value={selectedLink?.id ?? ""}
                onChange={setInviteLinkId}
                onOpen={inviteOptions.requestAll}
                onSearchChange={setInviteLinkSearch}
                disabled={
                  resolvingLink || detail.isError || registerLink.isPending
                }
                loading={resolvingLink || inviteOptions.loading}
                loadingLabel="Loading invite link…"
                placeholder="Select invite link"
                links={resolvingLink ? [] : inviteOptions.links}
                onCreate={async (url) => {
                  await registerLink.mutateAsync(url);
                }}
              />
            </FormField>
            {currentPromo?.telegramChannelId ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setInviteLinkMode("create")}
              >
                Create a new invite link
              </Button>
            ) : null}
          </>
        ) : currentPromo?.telegramChannelId ? (
          <TelegramInviteLinkCreateInline
            channelId={currentPromo.telegramChannelId}
            open
            onOpenChange={(open) => {
              if (!open) setInviteLinkMode("existing");
            }}
            onCreated={(link) => {
              setCreatedInviteLink(link);
              setInviteLinkId(link.id);
              setInviteLinkMode("existing");
            }}
          />
        ) : null}
        {inviteLinkMode === "existing" && selectedLink?.url ? (
          <div className="min-w-0 space-y-1 text-xs text-neutral-400">
            {promoContainsInviteToken(reusablePost) ? (
              <>
                <p>The bot will receive this link:</p>
                <p className="break-all text-sky-300">{selectedLink.url}</p>
              </>
            ) : (
              <p>
                This creative has no reusable link placeholder. Its original
                links will be preserved. Replace Telegram links with the invite
                placeholder in the promo editor to insert the selected link.
              </p>
            )}
          </div>
        ) : null}
        {inviteOptions.error ? (
          <FormError message="Could not load invite links." />
        ) : null}
        {connection.isError ? (
          <FormError message="Could not check the system bot connection." />
        ) : !connection.isLoading && !connection.data?.connected ? (
          <p className="text-xs text-amber-300">
            Connect the workspace system bot to send this promo.
          </p>
        ) : null}
        {!hasPromoPostContent(post) ? (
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
            onClick={() => void flow.send()}
          >
            <Send size={15} />
            {flow.sendStatus === "working"
              ? "Sending…"
              : flow.sendStatus === "done"
                ? "✅ Sent to bot"
                : "Send to bot"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
