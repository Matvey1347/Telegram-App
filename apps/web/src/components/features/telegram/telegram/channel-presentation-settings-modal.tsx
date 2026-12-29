"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TelegramChannel, TelegramInviteLinkOption } from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { ChannelAvatarEmojiControl } from "./channel-avatar-emoji-control";
import {
  Button,
  FormField,
  Input,
  Modal,
  Textarea,
} from "@/components/ui/primitives";
import {
  adCampaignKeys,
  networkKeys,
  telegramChannelKeys,
} from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";
import { useModalAction } from "@/hooks/use-modal-action";
import type { ChannelSettingsDraft } from "./channel-settings-draft";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { ChannelInviteLinkSelectField } from "./channel-invite-link-select-field";
import { TelegramInviteLinkMaintenanceModal } from "./telegram-invite-link-maintenance-modal";
import { useWindowText } from "./use-window-text";

export function ChannelPresentationSettingsModal({
  channel,
  onClose,
  embedded = false,
  draft,
  onDraftChange,
  onDraftLoaded = onDraftChange,
  onRegisterPendingChange,
  onIconPendingChange,
}: {
  channel: TelegramChannel;
  onClose: () => void;
  embedded?: boolean;
  draft?: ChannelSettingsDraft;
  onDraftChange?: (patch: Partial<ChannelSettingsDraft>) => void;
  /** Saved links the channel came without: they fill the form but are not a change of the member. */
  onDraftLoaded?: (patch: Partial<ChannelSettingsDraft>) => void;
  onRegisterPendingChange?: (pending: boolean) => void;
  /** A new emoji is being saved: the window that embeds this form holds its own Save. */
  onIconPendingChange?: (pending: boolean) => void;
}) {
  const { say } = useWindowText();
  const queryClient = useQueryClient();
  const [localDraft, setLocalDraft] = useState({
    description: channel.shortDescription || "",
    tgStatUrl: channel.tgStatUrl || "",
    publicInviteLinkId: channel.publicInviteLinkId || "",
    presentationIconId: channel.presentationIconId || "",
    presentationIconDirty: false,
    defaultInviteLinkId: channel.defaultInviteLinkId || "",
    botInviteLinkId: channel.botInviteLinkId || "",
    broadcastInviteLinkId: channel.broadcastInviteLinkId || "",
    audienceTransferInviteLinkId: channel.audienceTransferInviteLinkId || "",
    folderDefaultInviteLinkIds: channel.folderDefaultInviteLinkIds ?? [],
    mutualPromotionInviteLinkIds: channel.mutualPromotionInviteLinkIds ?? [],
  });
  const [iconPending, setIconPending] = useState(false);
  const [refreshLinksOpen, setRefreshLinksOpen] = useState(false);
  const [createdLinks, setCreatedLinks] = useState<TelegramInviteLinkOption[]>([]);
  const values = draft ?? localDraft;
  const update = (patch: Partial<ChannelSettingsDraft>) => {
    if (onDraftChange) onDraftChange(patch);
    else setLocalDraft((current) => ({ ...current, ...patch }));
  };
  const linkOptions = useTelegramInviteLinkOptions({
    channelId: channel.id,
    seedLinks: createdLinks,
    selectedId: values.defaultInviteLinkId,
    selectedIds: [
      values.defaultInviteLinkId,
      values.publicInviteLinkId,
      values.botInviteLinkId,
      values.broadcastInviteLinkId,
      values.audienceTransferInviteLinkId,
      ...values.folderDefaultInviteLinkIds,
      ...values.mutualPromotionInviteLinkIds,
    ].filter(Boolean),
  });
  const hydratedPurposeLinksForChannel = useRef<string | null>(null);
  useEffect(() => {
    if (
      linkOptions.loading ||
      !linkOptions.links.length ||
      hydratedPurposeLinksForChannel.current === channel.id
    )
      return;
    hydratedPurposeLinksForChannel.current = channel.id;
    const patch: Partial<ChannelSettingsDraft> = {};
    const savedDefault = linkOptions.links.find(
      (link) => link.isDefaultForChannel,
    )?.id;
    const savedBot = linkOptions.links.find((link) => link.isDefaultForBot)?.id;
    const savedBroadcast = linkOptions.links.find(
      (link) => link.isDefaultForBroadcast,
    )?.id;
    const savedAudienceTransfer = linkOptions.links.find(
      (link) => link.isDefaultForAudienceTransfer,
    )?.id;
    const savedFolders = linkOptions.links
      .filter((link) => link.isDefaultForFolders)
      .map((link) => link.id);
    const savedMutualPromotion = linkOptions.links
      .filter((link) => link.isDefaultForMutualPromotion)
      .map((link) => link.id);
    if (!values.defaultInviteLinkId && savedDefault)
      patch.defaultInviteLinkId = savedDefault;
    if (!values.botInviteLinkId && savedBot) patch.botInviteLinkId = savedBot;
    if (!values.broadcastInviteLinkId && savedBroadcast)
      patch.broadcastInviteLinkId = savedBroadcast;
    if (!values.audienceTransferInviteLinkId && savedAudienceTransfer)
      patch.audienceTransferInviteLinkId = savedAudienceTransfer;
    if (!values.folderDefaultInviteLinkIds.length && savedFolders.length)
      patch.folderDefaultInviteLinkIds = savedFolders;
    if (
      !values.mutualPromotionInviteLinkIds.length &&
      savedMutualPromotion.length
    )
      patch.mutualPromotionInviteLinkIds = savedMutualPromotion;
    if (!Object.keys(patch).length) return;
    if (onDraftLoaded) onDraftLoaded(patch);
    // The query is the source of truth when a compact channel card omits its saved link roles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    else setLocalDraft((current) => ({ ...current, ...patch }));
  }, [
    channel.id,
    linkOptions.links,
    linkOptions.loading,
    onDraftLoaded,
    values.botInviteLinkId,
    values.broadcastInviteLinkId,
    values.audienceTransferInviteLinkId,
    values.defaultInviteLinkId,
    values.folderDefaultInviteLinkIds.length,
    values.mutualPromotionInviteLinkIds.length,
  ]);
  const selectedInviteLinkId =
    values.defaultInviteLinkId || linkOptions.initialLink?.id || "";
  const links = useMemo(
    () =>
      linkOptions.links.map((link) => ({
        ...link,
        isPublicForChannel: link.id === values.publicInviteLinkId,
        isDefaultForChannel: link.id === selectedInviteLinkId,
        isDefaultForBot: link.id === values.botInviteLinkId,
        isDefaultForBroadcast: link.id === values.broadcastInviteLinkId,
        isDefaultForAudienceTransfer:
          link.id === values.audienceTransferInviteLinkId,
        isDefaultForFolders: values.folderDefaultInviteLinkIds.includes(
          link.id,
        ),
        isDefaultForMutualPromotion:
          values.mutualPromotionInviteLinkIds.includes(link.id),
      })),
    [
      linkOptions.links,
      selectedInviteLinkId,
      values.botInviteLinkId,
      values.broadcastInviteLinkId,
      values.audienceTransferInviteLinkId,
      values.folderDefaultInviteLinkIds,
      values.mutualPromotionInviteLinkIds,
    ],
  );

  const registerLink = useRegisterTelegramInviteLink({
    channelId: channel.id,
    onRegistered: () => undefined,
    onPendingChange: onRegisterPendingChange,
  });
  const registerAndSelect = async (
    url: string,
    target:
      | "default"
      | "public"
      | "folders"
      | "vp"
      | "bot"
      | "broadcast"
      | "transfer",
  ) => {
    const result = await registerLink.mutateAsync(url.trim());
    if (target === "default") update({ defaultInviteLinkId: result.id });
    if (target === "public") update({ publicInviteLinkId: result.id });
    if (target === "folders") {
      update({
        folderDefaultInviteLinkIds: selectPrimaryInviteLink(
          values.folderDefaultInviteLinkIds,
          result.id,
        ),
      });
    }
    if (target === "vp") {
      update({
        mutualPromotionInviteLinkIds: selectPrimaryInviteLink(
          values.mutualPromotionInviteLinkIds,
          result.id,
        ),
      });
    }
    if (target === "bot") update({ botInviteLinkId: result.id });
    if (target === "broadcast") update({ broadcastInviteLinkId: result.id });
    if (target === "transfer")
      update({ audienceTransferInviteLinkId: result.id });
  };
  const saveAction = useModalAction();
  const save = async () => {
    const result = await saveAction.run(async () => {
      await telegramChannelsApi.updateQuiet(channel.id, {
        shortDescription: values.description.trim() || null,
        tgStatUrl: values.tgStatUrl.trim() || null,
        publicInviteLinkId: values.publicInviteLinkId || null,
        ...(values.presentationIconDirty ? { presentationIconId: values.presentationIconId || null } : {}),
        defaultInviteLinkId: selectedInviteLinkId || null,
        botInviteLinkId: values.botInviteLinkId || null,
        broadcastInviteLinkId: values.broadcastInviteLinkId || null,
        audienceTransferInviteLinkId:
          values.audienceTransferInviteLinkId || null,
        folderDefaultInviteLinkIds: values.folderDefaultInviteLinkIds,
        mutualPromotionInviteLinkIds: values.mutualPromotionInviteLinkIds,
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.lists(),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.cardLists(),
        }),
        queryClient.invalidateQueries({ queryKey: networkKeys.list() }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.detail(channel.id),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.inviteLinks(channel.id),
        }),
        queryClient.invalidateQueries({
          queryKey: telegramChannelKeys.trafficAttribution(channel.id),
        }),
        // A campaign tracks the channel's selected system bot link.  Refetch
        // open campaign cards immediately after that role changes.
        queryClient.invalidateQueries({ queryKey: adCampaignKeys.list() }),
        // Saved messages read each channel's invite links from this source.
        queryClient.invalidateQueries({
          queryKey: telegramMessageTemplateKeys.sources(),
        }),
      ]);
    }, { successMessage: say("channelWindows.appearanceSaved") });
    if (result.status === "success") onClose();
  };

  const footer = (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>
        {say("channelWindows.cancel")}
      </Button>
      <Button
        type="button"
        onClick={() => void save()}
        loading={saveAction.pending}
        disabled={registerLink.isPending || iconPending}
      >
        {say("channelWindows.save")}
      </Button>
    </div>
  );

  const content = (
    <div className="space-y-4">
      <p className="text-sm text-neutral-400">
        {say("channelWindows.appearanceHint")}
      </p>
      <ChannelAvatarEmojiControl
        onPendingChange={onIconPendingChange ?? setIconPending}
        channel={channel}
        selectedIconId={values.presentationIconId || null}
        selectionDirty={Boolean(values.presentationIconDirty)}
        onChange={(value, manualChange) => update({ presentationIconId: value || "", presentationIconDirty: manualChange })}
      />
      <FormField label={say("channelWindows.shortDescription")}>
        <Textarea
          value={values.description}
          maxLength={240}
          rows={2}
          onChange={(event) => update({ description: event.target.value })}
          placeholder={say("channelWindows.shortDescriptionHint")}
          className="min-h-16 resize-y whitespace-pre-wrap"
        />
        <p className="mt-1 text-right text-xs text-neutral-500">
          {values.description.length}/240
        </p>
      </FormField>
      <FormField label={say("channelWindows.tgStatLink")}>
        <Input
          type="url"
          value={values.tgStatUrl}
          onChange={(event) => update({ tgStatUrl: event.target.value })}
          placeholder="https://tgstat.com/channel/..."
        />
      </FormField>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setRefreshLinksOpen(true)}
        >
          {say("channelWindows.refreshLinks")}
        </Button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.publicLink")}
          required
          value={values.publicInviteLinkId}
          links={links}
          placeholder={say("channelWindows.selectPublicLink")}
          helpText={say("channelWindows.publicLinkHint")}
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(publicInviteLinkId) => update({ publicInviteLinkId })}
          onCreate={(url) => registerAndSelect(url, "public")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.mainLink")}
          required
          value={selectedInviteLinkId}
          links={links}
          placeholder={say("channelWindows.selectLink")}
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(defaultInviteLinkId) => update({ defaultInviteLinkId })}
          onCreate={(url) => registerAndSelect(url, "default")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.vpLink")}
          required
          value={values.mutualPromotionInviteLinkIds[0] || ""}
          links={links}
          placeholder={say("channelWindows.selectVpLink")}
          helpText={
            values.mutualPromotionInviteLinkIds.length > 1
              ? say("channelWindows.legacyVp", { count: values.mutualPromotionInviteLinkIds.length - 1 })
              : say("channelWindows.vpLinkHint")
          }
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(inviteLinkId) =>
            update({
              mutualPromotionInviteLinkIds: selectPrimaryInviteLink(
                values.mutualPromotionInviteLinkIds,
                inviteLinkId,
              ),
            })
          }
          onCreate={(url) => registerAndSelect(url, "vp")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.foldersLink")}
          value={values.folderDefaultInviteLinkIds[0] || ""}
          links={links}
          placeholder={say("channelWindows.selectFoldersLink")}
          helpText={
            values.folderDefaultInviteLinkIds.length > 1
              ? say("channelWindows.legacyFolders", { count: values.folderDefaultInviteLinkIds.length - 1 })
              : say("channelWindows.foldersLinkHint")
          }
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(inviteLinkId) =>
            update({
              folderDefaultInviteLinkIds: selectPrimaryInviteLink(
                values.folderDefaultInviteLinkIds,
                inviteLinkId,
              ),
            })
          }
          onCreate={(url) => registerAndSelect(url, "folders")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.botLink")}
          required
          value={values.botInviteLinkId}
          links={links}
          placeholder={say("channelWindows.selectBotLink")}
          helpText={say("channelWindows.botLinkHint")}
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(botInviteLinkId) => update({ botInviteLinkId })}
          onCreate={(url) => registerAndSelect(url, "bot")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.newsletterLink")}
          required
          value={values.broadcastInviteLinkId}
          links={links}
          placeholder={say("channelWindows.selectNewsletterLink")}
          helpText={say("channelWindows.newsletterLinkHint")}
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(broadcastInviteLinkId) =>
            update({ broadcastInviteLinkId })
          }
          onCreate={(url) => registerAndSelect(url, "broadcast")}
        />
        <ChannelInviteLinkSelectField
          channelId={channel.id}
          onLinkCreated={(link) => setCreatedLinks((current) => [...current, link])}
          label={say("channelWindows.transferLink")}
          required
          value={values.audienceTransferInviteLinkId}
          links={links}
          placeholder={say("channelWindows.selectTransferLink")}
          helpText={say("channelWindows.transferLinkHint")}
          disabled={registerLink.isPending}
          loading={linkOptions.loading}
          onOpen={linkOptions.requestAll}
          onChange={(audienceTransferInviteLinkId) =>
            update({ audienceTransferInviteLinkId })
          }
          onCreate={(url) => registerAndSelect(url, "transfer")}
        />
      </div>
      {registerLink.isError ? (
        <p className="text-sm text-rose-300">
          {say("channelWindows.linkNotVerified")}
        </p>
      ) : null}
    </div>
  );
  return (
    <>
      {embedded ? (
        content
      ) : (
        <Modal open onClose={onClose} title={say("channelWindows.channelAppearance")} size="sm" loading={saveAction.pending || registerLink.isPending} footer={footer}>
          {content}
        </Modal>
      )}
      <TelegramInviteLinkMaintenanceModal
        channelId={channel.id}
        open={refreshLinksOpen}
        onClose={() => setRefreshLinksOpen(false)}
        onAssignments={(assignments) => update(assignments as Partial<ChannelSettingsDraft>)}
      />
    </>
  );
}

export function selectPrimaryInviteLink(existing: string[], selected: string) {
  if (!selected) return [];
  // Older workspaces can have more than one purpose link. Keep those IDs as
  // historical source assignments; this form only selects one primary link
  // for new folders and mutual-promotion posts.
  return [selected, ...existing.filter((id) => id !== selected)];
}
