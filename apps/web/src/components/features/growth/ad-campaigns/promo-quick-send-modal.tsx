"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { replaceAllLinksInPost } from "@telegram-system/shared";
import {
  promosApi,
  telegramSystemBotApi,
  type Promo,
  type TelegramInviteLink,
} from "@/lib/api";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { TelegramInviteLinkSelect } from "@/components/features/telegram/telegram/telegram-invite-link-select";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import { telegramSystemBotKeys } from "@/lib/query-keys";
import { useTelegramSystemBotPostFlow } from "@/hooks/use-telegram-system-bot-post-flow";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, FormError, FormField, Modal } from "@/components/ui/primitives";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import { hasPromoPostContent, postFromPromo } from "./promo-form-model";
import { renderPromoInviteLink } from "./promo-invite-template";
import { useUiText } from "@/i18n/ui-text";

export function PromoQuickSendModal({
  promo,
  onClose,
  draft = false,
}: {
  promo: Promo;
  draft?: boolean;
  onClose: () => void;
}) {
  const tx = useUiText();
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
  // Kept on purpose: old promos still hold `{{invite_link}}` and would reach
  // the bot with the literal placeholder without their saved link. A link
  // chosen below replaces every link anyway, so this only affects "no choice".
  const legacyPost = currentPromo?.defaultInviteLink?.url
    ? renderPromoInviteLink(post, currentPromo.defaultInviteLink.url)
    : post;
  const channelId = currentPromo?.telegramChannelId ?? promo.telegramChannelId;
  const [inviteLinkId, setInviteLinkId] = useState("");
  // Invite links load only once the person opens the selector or picks one.
  const [linksWanted, setLinksWanted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [inviteLinkSearch, setInviteLinkSearch] = useState("");
  const [createdLink, setCreatedLink] = useState<TelegramInviteLink | null>(
    null,
  );
  const inviteOptions = useTelegramInviteLinkOptions({
    channelId,
    selectedId: inviteLinkId,
    seedLinks: createdLink ? [createdLink] : [],
    enabled: Boolean(
      currentPromo && channelId && (linksWanted || inviteLinkId),
    ),
    search: inviteLinkSearch,
    searchMinimumLength: 2,
  });
  const registerLink = useRegisterTelegramInviteLink({
    channelId: channelId ?? "",
    onRegistered: (link) => setInviteLinkId(link.id),
  });
  // The optional chosen link replaces every link of the post before sending.
  const selectedUrl = inviteLinkId
    ? inviteOptions.links.find((link) => link.id === inviteLinkId)?.url
    : undefined;
  const sendPost = useMemo(
    () =>
      selectedUrl
        ? replaceAllLinksInPost(legacyPost, selectedUrl).post
        : legacyPost,
    [legacyPost, selectedUrl],
  );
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
    errorCopy: { preview: tx("Could not send the promo to the system bot.") },
  });
  const sent = flow.sendStatus === "done";
  useEffect(() => {
    if (sent) onClose();
  }, [sent, onClose]);
  const canSend = Boolean(
    currentPromo &&
    connection.data?.connected &&
    hasPromoPostContent(post) &&
    // A chosen link must be resolved to its URL before the post can go out.
    (!inviteLinkId || selectedUrl) &&
    flow.sendStatus !== "working",
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={tx("Send promo to bot")}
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
        {channelId ? (
          creating ? (
            <TelegramInviteLinkCreateInline
              channelId={channelId}
              open
              onOpenChange={(open) => {
                if (!open) setCreating(false);
              }}
              onCreated={(link) => {
                setCreatedLink(link);
                setInviteLinkId(link.id);
                setCreating(false);
              }}
            />
          ) : (
            <div className="min-w-0 space-y-2">
              <FormField label={tx("Link")}>
                <TelegramInviteLinkSelect
                  value={inviteLinkId}
                  onChange={setInviteLinkId}
                  onOpen={() => {
                    setLinksWanted(true);
                    inviteOptions.requestAll();
                  }}
                  onSearchChange={setInviteLinkSearch}
                  disabled={registerLink.isPending}
                  loading={inviteOptions.loading}
                  loadingLabel={tx("Loading invite links…")}
                  placeholder={tx("Keep the post links as they are")}
                  links={inviteOptions.links}
                  onCreate={async (url) => {
                    await registerLink.mutateAsync(url);
                  }}
                />
              </FormField>
              {selectedUrl ? (
                <p className="break-all text-xs text-sky-300">
                  {tx("All links of the post will be replaced with {url}", { url: selectedUrl })}
                </p>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setCreating(true)}
              >
                {tx("Create a new invite link")}
              </Button>
            </div>
          )
        ) : null}
        {inviteOptions.error ? (
          <FormError message={tx("Could not load invite links.")} />
        ) : null}
        {detail.isLoading ? (
          <p className="text-xs text-neutral-400">{tx("Loading promo post…")}</p>
        ) : null}
        {detail.isError ? (
          <FormError message={tx("Could not load the promo post.")} />
        ) : null}
        {connection.isError ? (
          <FormError message={tx("Could not check the system bot connection.")} />
        ) : !connection.isLoading && !connection.data?.connected ? (
          <p className="text-xs text-amber-300">
            {tx("Connect the workspace system bot to send this promo.")}
          </p>
        ) : null}
        {currentPromo && !hasPromoPostContent(post) ? (
          <p className="text-xs text-amber-300">
            {tx("Add promo post content before sending it.")}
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
            {tx("Cancel")}
          </Button>
          <Button
            type="button"
            className="w-full sm:w-auto"
            disabled={!canSend}
            loading={flow.sendStatus === "working"}
            onClick={() => void flow.send()}
          >
            <Send size={15} />
            {tx("Send to bot")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
