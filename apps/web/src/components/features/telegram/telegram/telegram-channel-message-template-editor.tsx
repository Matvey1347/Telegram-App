"use client";

import { useUiText } from "@/i18n/ui-text";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Save } from "lucide-react";
import type {
  TelegramChannelMessageTemplate,
  TelegramChannelMessageTemplatePayload,
  TelegramMessageTemplatePriceRounding,
  TelegramMessageTemplateViewsRounding,
  TelegramMessageTemplateGroupMode,
  ResolvedEmoji,
} from "@telegram-system/shared";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { telegramChannelsApi, telegramSystemBotApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import {
  Button,
  Card,
  ErrorState,
  FormField,
  Input,
} from "@/components/ui/primitives";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { TelegramPostPreview } from "./telegram-post-preview";
import {
  readTelegramChannelMessageTemplateLayout,
  renderTelegramChannelMessageTemplate,
} from "./telegram-channel-message-template-format";
import {
  TelegramChannelMessageTemplateEditorTabs,
  type TelegramChannelMessageTemplateEditorSection,
} from "./telegram-channel-message-template-editor-tabs";
import {
  emptyTelegramMessageTemplatePayload,
  DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON,
  type TelegramChannelMessageTemplateDraftForm,
} from "./telegram-channel-message-template-draft";
import type {
  WorkspaceDraftPreview,
  WorkspaceFormDraft,
} from "@/lib/workspace-modal-drafts";
import {
  telegramChannelMessageTemplatesApi,
  telegramMessageTemplateKeys,
} from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { useAppToast } from "@/providers/toast-provider";
import { TelegramChannelMessageTemplateSettings } from "./telegram-channel-message-template-settings";
import { TelegramChannelMessageTemplatePreviewSkeleton } from "./telegram-channel-message-template-preview-skeleton";
import { useTelegramChannelMessageTemplatePriceMode } from "./use-telegram-channel-message-template-price-mode";
import { useMessageTemplateText } from "./use-message-template-text";
import {
  useClassicMessageTemplateEditorLook,
  type MessageTemplateEditorLook,
} from "./message-template-editor-look";

type TemplateEditorLocalDraft = TelegramChannelMessageTemplateDraftForm & {
  iconPresentation?: ResolvedEmoji | null;
};

export function TelegramChannelMessageTemplateEditor({
  channels,
  networks,
  initial,
  look: designLook,
  footerHost,
  onDraftChange,
  onClearDraft,
  onSaved,
}: {
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  initial?:
    | TelegramChannelMessageTemplate
    | WorkspaceFormDraft<TelegramChannelMessageTemplateDraftForm>
    | TemplateEditorLocalDraft;
  /** What a design draws its own way; the classic one by default. */
  look?: MessageTemplateEditorLook;
  /**
   * The window footer for the Send and Save buttons, null until it is mounted.
   * Without it the buttons stay under the preview.
   */
  footerHost?: HTMLElement | null;
  onDraftChange: (
    value: TelegramChannelMessageTemplateDraftForm,
    preview: WorkspaceDraftPreview,
  ) => void;
  onClearDraft: () => void;
  onSaved: () => void;
}) {
  const tx = useUiText();
  const classicLook = useClassicMessageTemplateEditorLook();
  const look = designLook ?? classicLook;
  const sourceForm = initial
    ? "form" in initial
      ? initial.form.payload
      : "payload" in initial
        ? initial.payload
        : initial
    : emptyTelegramMessageTemplatePayload();
  const savedTemplateId = initial
    ? "form" in initial
      ? initial.form.savedTemplateId
      : "payload" in initial
        ? initial.savedTemplateId
        : initial.id
    : null;
  const [title, setTitle] = useState(sourceForm.title || "");
  const [iconId, setIconId] = useState(sourceForm.iconId || "");
  const [iconPending, setIconPending] = useState(false);
  const [iconPresentation, setIconPresentation] =
    useState<ResolvedEmoji | null>(
      initial
        ? "form" in initial
          ? (initial.preview?.icon ?? null)
          : "payload" in initial
            ? (initial.iconPresentation ?? null)
            : (initial.iconPresentation ?? null)
        : DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON,
    );
  const [mode, setMode] = useState<"network" | "channels">(
    sourceForm.scopeMode === "NETWORK" ? "network" : "channels",
  );
  const [networkId, setNetworkId] = useState(
    sourceForm.networkId ||
      (sourceForm.scopeMode === "NETWORK"
        ? networks.find((network) => network.isSystem)?.id || ""
        : ""),
  );
  const [channelIds, setChannelIds] = useState(
    sourceForm.scopeMode === "CHANNELS" ? sourceForm.channelIds : [],
  );
  const [channelOrderIds, setChannelOrderIds] = useState(sourceForm.channelIds);
  const [groupChannels, setGroupChannels] = useState(
    sourceForm.groupChannels ?? false,
  );
  const [groupMode, setGroupMode] = useState<TelegramMessageTemplateGroupMode>(
    sourceForm.groupMode ?? "CUSTOM",
  );
  const [channelGroupLabels, setChannelGroupLabels] = useState(
    sourceForm.channelGroupLabels ?? {},
  );
  const [channelGroupHeaderTemplate, setChannelGroupHeaderTemplate] = useState(
    sourceForm.channelGroupHeaderTemplate ??
      "{{group}} — {{count}} saved channels",
  );
  const [introText, setIntroText] = useState(sourceForm.introText ?? "");
  const [audienceSummaryTemplate, setAudienceSummaryTemplate] = useState(
    sourceForm.audienceSummaryTemplate ?? "",
  );
  const [outroText, setOutroText] = useState(sourceForm.outroText ?? "");
  const [activeSection, setActiveSection] =
    useState<TelegramChannelMessageTemplateEditorSection>("text");
  const [layout, setLayout] = useState(() => ({
    ...readTelegramChannelMessageTemplateLayout(sourceForm.bodyTemplate),
    showProductViews: sourceForm.showProductViews ?? false,
  }));
  const [viewProductNames, setViewProductNames] = useState(
    sourceForm.viewProductNames ?? [],
  );
  const [showTotalViews, setShowTotalViews] = useState(
    sourceForm.showTotalViews ?? false,
  );
  const [viewsEmoji, setViewsEmoji] = useState(sourceForm.viewsEmoji ?? "👁");
  const [totalViewsLabel, setTotalViewsLabel] = useState(
    sourceForm.totalViewsLabel ?? "Total views",
  );
  const [viewsRounding, setViewsRounding] =
    useState<TelegramMessageTemplateViewsRounding>(
      sourceForm.viewsRounding ?? "NONE",
    );
  const { bodyTemplate, priceMode, setPriceMode } =
    useTelegramChannelMessageTemplatePriceMode(sourceForm.bodyTemplate, layout);
  const [overrideInviteLinks, setOverrideInviteLinks] = useState(
    sourceForm.overrideInviteLinks,
  );
  const [inviteLinkOverrides, setInviteLinkOverrides] = useState(
    sourceForm.inviteLinkOverrides,
  );
  const [excludedProductNames, setExcludedProductNames] = useState(
    sourceForm.excludedProductNames ?? [],
  );
  const [priceRounding, setPriceRounding] =
    useState<TelegramMessageTemplatePriceRounding>(
      sourceForm.priceRounding ?? "NONE",
    );
  const [priceCurrency, setPriceCurrency] = useState(
    sourceForm.priceCurrency || "UAH",
  );
  const [targetTotal, setTargetTotal] = useState(sourceForm.targetTotal ?? "");
  const [productNameOverrides, setProductNameOverrides] = useState(
    sourceForm.productNameOverrides ?? {},
  );
  const [bundleOfferEnabled, setBundleOfferEnabled] = useState(
    sourceForm.bundleOfferEnabled ?? false,
  );
  const [bundleDiscountPercent, setBundleDiscountPercent] = useState(
    sourceForm.bundleDiscountPercent ?? 10,
  );
  const [bundleBasePriceOverrides, setBundleBasePriceOverrides] = useState(
    sourceForm.bundleBasePriceOverrides ?? {},
  );
  const [bundleOfferTemplate, setBundleOfferTemplate] = useState(
    sourceForm.bundleOfferTemplate ??
      "\n\n🔥 При розміщенні одразу у всіх {{channel_count}} каналах — знижка {{discount_percent}}%:\n{{bundle_rows}}",
  );
  const [sendError, setSendError] = useState("");
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const { say } = useMessageTemplateText();
  const selectedNetwork = networks.find((network) => network.id === networkId);
  const resolvedChannelIds = useMemo(() => {
    const valid = new Set(channels.map((channel) => channel.id));
    const selectedIds =
      mode === "channels"
        ? channelIds
        : (selectedNetwork?.channels || []).map((channel) => channel.id);
    const available = new Set(selectedIds.filter((id) => valid.has(id)));
    return [
      ...new Set([
        ...channelOrderIds.filter((id) => available.has(id)),
        ...selectedIds.filter((id) => available.has(id)),
      ]),
    ];
  }, [channelIds, channelOrderIds, channels, mode, selectedNetwork]);

  useEffect(() => {
    if (mode !== "network" || networkId) return;
    const systemNetwork = networks.find((network) => network.isSystem);
    // Restore the virtual All network after its query arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (systemNetwork) setNetworkId(systemNetwork.id);
  }, [mode, networkId, networks]);
  const stableSourceIds = useMemo(
    () => [...new Set(resolvedChannelIds)].sort(),
    [resolvedChannelIds],
  );
  const payload = useMemo<TelegramChannelMessageTemplatePayload>(
    () => ({
      title: title.trim() || null,
      iconId: iconId || null,
      scopeMode: mode === "network" ? "NETWORK" : "CHANNELS",
      networkId:
        mode === "network" && !selectedNetwork?.isSystem
          ? networkId || null
          : null,
      channelIds: resolvedChannelIds,
      groupChannels,
      groupMode,
      channelGroupLabels,
      channelGroupHeaderTemplate: channelGroupHeaderTemplate.trim() || null,
      introText: introText.trim() ? introText : null,
      audienceSummaryTemplate: audienceSummaryTemplate.trim()
        ? audienceSummaryTemplate
        : null,
      outroText: outroText.trim() ? outroText : null,
      bodyTemplate,
      overrideInviteLinks,
      inviteLinkOverrides,
      excludedProductNames,
      showProductViews: layout.showProductViews,
      viewProductNames,
      showTotalViews,
      viewsEmoji: viewsEmoji.trim() || "👁",
      totalViewsLabel: totalViewsLabel.trim() || "Total views",
      viewsRounding,
      priceRounding,
      priceCurrency: priceCurrency || "UAH",
      targetTotal: targetTotal.trim() || null,
      productNameOverrides,
      bundleOfferEnabled,
      bundleDiscountPercent,
      bundleBasePriceOverrides,
      bundleOfferTemplate: bundleOfferTemplate.trim()
        ? bundleOfferTemplate
        : null,
    }),
    [
      bodyTemplate,
      bundleBasePriceOverrides,
      bundleOfferTemplate,
      bundleDiscountPercent,
      bundleOfferEnabled,
      excludedProductNames,
      layout.showProductViews,
      viewProductNames,
      showTotalViews,
      viewsEmoji,
      totalViewsLabel,
      viewsRounding,
      groupChannels,
      groupMode,
      channelGroupLabels,
      channelGroupHeaderTemplate,
      introText,
      audienceSummaryTemplate,
      outroText,
      iconId,
      inviteLinkOverrides,
      mode,
      networkId,
      overrideInviteLinks,
      priceRounding,
      priceCurrency,
      productNameOverrides,
      selectedNetwork?.isSystem,
      targetTotal,
      resolvedChannelIds,
      title,
    ],
  );
  const sourceQuery = useQuery({
    queryKey: telegramMessageTemplateKeys.source(stableSourceIds),
    queryFn: () => telegramChannelMessageTemplatesApi.source(stableSourceIds),
    enabled: stableSourceIds.length > 0,
    staleTime: 30_000,
  });
  const channelAvatarEmojiPacks = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled: stableSourceIds.length > 0,
    staleTime: 5 * 60_000,
  });
  const orderedSourceChannels = useMemo(() => {
    const byId = new Map(
      (sourceQuery.data?.channels || []).map((channel) => [
        channel.id,
        channel,
      ]),
    );
    return resolvedChannelIds.flatMap((id) => {
      const channel = byId.get(id);
      return channel ? [channel] : [];
    });
  }, [resolvedChannelIds, sourceQuery.data?.channels]);
  const availableProductNames = useMemo(
    () =>
      [
        ...new Set(
          (sourceQuery.data?.channels ?? []).flatMap((channel) =>
            channel.products.map((product) => product.name),
          ),
        ),
      ].sort((left, right) =>
        left.localeCompare(right, undefined, { numeric: true }),
      ),
    [sourceQuery.data?.channels],
  );
  const renderedText = useMemo(
    () =>
      renderTelegramChannelMessageTemplate(
        bodyTemplate,
        orderedSourceChannels,
        {
          channelOrder: resolvedChannelIds,
          groupChannels,
          groupMode,
          channelGroupLabels,
          channelGroupHeaderTemplate,
          introText,
          audienceSummaryTemplate,
          outroText,
          overrideInviteLinks,
          inviteLinkOverrides,
          excludedProductNames,
          showProductViews: layout.showProductViews,
          viewProductNames,
          showTotalViews,
          viewsEmoji: viewsEmoji.trim() || "👁",
          totalViewsLabel: totalViewsLabel.trim() || "Total views",
          viewsRounding,
          priceRounding,
          priceCurrency,
          targetTotal: targetTotal.trim() || null,
          productNameOverrides,
          bundleOfferEnabled,
          bundleDiscountPercent,
          bundleBasePriceOverrides,
          bundleOfferTemplate,
        },
      ),
    [
      bodyTemplate,
      bundleBasePriceOverrides,
      bundleDiscountPercent,
      bundleOfferEnabled,
      bundleOfferTemplate,
      excludedProductNames,
      layout.showProductViews,
      viewProductNames,
      showTotalViews,
      viewsEmoji,
      totalViewsLabel,
      viewsRounding,
      groupChannels,
      groupMode,
      channelGroupLabels,
      channelGroupHeaderTemplate,
      introText,
      audienceSummaryTemplate,
      outroText,
      inviteLinkOverrides,
      overrideInviteLinks,
      priceRounding,
      priceCurrency,
      productNameOverrides,
      orderedSourceChannels,
      resolvedChannelIds,
      targetTotal,
    ],
  );

  useEffect(() => {
    onDraftChange(
      { payload, savedTemplateId },
      {
        title: payload.title || say("messageTemplates.untitled"),
        icon: iconPresentation,
        badge: say("messageTemplates.localDraft"),
      },
    );
  }, [iconPresentation, onDraftChange, payload, savedTemplateId, say]);

  const save = useMutation({
    mutationFn: () =>
      savedTemplateId
        ? telegramChannelMessageTemplatesApi.update(savedTemplateId, payload)
        : telegramChannelMessageTemplatesApi.create(payload),
    onSuccess: async () => {
      onClearDraft();
      await queryClient.invalidateQueries({
        queryKey: telegramMessageTemplateKeys.all,
      });
      pushToast(say("messageTemplates.savedToast"), "success");
      onSaved();
    },
  });
  const send = useMutation({
    mutationFn: () =>
      telegramSystemBotApi.sendPostPreview({
        title: title.trim() || say("messageTemplates.previewTitle"),
        text: renderedText,
        imageUrls: [],
        buttonRows: [],
      }),
    onMutate: () => setSendError(""),
    onSuccess: () => pushToast(say("messageTemplates.sent"), "success"),
    onError: () => setSendError(say("messageTemplates.sendFailed")),
  });
  const canUse = stableSourceIds.length > 0 && bodyTemplate.trim().length > 0;
  const actions = (
    <>
      <Button
        type="button"
        variant="secondary"
        disabled={!canUse || sourceQuery.isFetching || send.isPending}
        onClick={() => send.mutate()}
      >
        <Bot size={16} />
        {say(
          send.isPending
            ? "messageTemplates.footer.sending"
            : "messageTemplates.footer.send",
        )}
      </Button>
      <Button
        type="button"
        disabled={!canUse || iconPending || save.isPending}
        onClick={() => save.mutate()}
      >
        <Save size={16} />
        {say(
          save.isPending
            ? "messageTemplates.footer.saving"
            : "messageTemplates.footer.save",
        )}
      </Button>
    </>
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,.75fr)]">
        <Card className="min-w-0 space-y-4">
          <IconNameField
            label={say("messageTemplates.editor.name")}
            picker={{
              compact: true, iconOnly: true, allowImages: false,
              iconId: iconId || null,
              icon: iconPresentation ?? DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON,
              buttonLabel: say("messageTemplates.editor.chooseEmoji"),
              onPendingChange: setIconPending,
              onChange: (value, presentation) => {
                setIconId(value || "");
                setIconPresentation(presentation ?? null);
              },
            }}
            input={{
              value: title,
              onChange: (event) => setTitle(event.target.value),
              placeholder: say("messageTemplates.editor.namePlaceholder"),
            }}
            classic={(picker, input) => (
              <div className="grid items-end gap-2 sm:grid-cols-[40px_minmax(0,1fr)]">
                <FormField label={say("messageTemplates.editor.emoji")}>{picker}</FormField>
                <FormField label={say("messageTemplates.editor.name")}>{input}</FormField>
              </div>
            )}
          />
          <TelegramChannelMessageTemplateEditorTabs
            value={activeSection}
            onChange={setActiveSection}
          />
          <TelegramChannelMessageTemplateSettings
            section={activeSection}
            look={look}
            channels={channels}
            networks={networks}
            mode={mode}
            networkId={networkId}
            channelIds={channelIds}
            groupChannels={groupChannels}
            groupMode={groupMode}
            channelGroupLabels={channelGroupLabels}
            channelGroupHeaderTemplate={channelGroupHeaderTemplate}
            introText={introText}
            audienceSummaryTemplate={audienceSummaryTemplate}
            outroText={outroText}
            layout={layout}
            overrideInviteLinks={overrideInviteLinks}
            inviteLinkOverrides={inviteLinkOverrides}
            sourceChannels={orderedSourceChannels}
            availableProductNames={availableProductNames}
            viewProductNames={viewProductNames}
            showTotalViews={showTotalViews}
            viewsEmoji={viewsEmoji}
            totalViewsLabel={totalViewsLabel}
            viewsRounding={viewsRounding}
            excludedProductNames={excludedProductNames}
            priceRounding={priceRounding}
            priceMode={priceMode}
            productNameOverrides={productNameOverrides}
            bundleOfferEnabled={bundleOfferEnabled}
            bundleDiscountPercent={bundleDiscountPercent}
            bundleBasePriceOverrides={bundleBasePriceOverrides}
            bundleOfferTemplate={bundleOfferTemplate}
            onModeChange={setMode}
            onNetworkChange={setNetworkId}
            onChannelsChange={setChannelIds}
            onOrderChange={setChannelOrderIds}
            onGroupChannelsChange={setGroupChannels}
            onGroupModeChange={setGroupMode}
            onChannelGroupLabelsChange={setChannelGroupLabels}
            onChannelGroupHeaderTemplateChange={setChannelGroupHeaderTemplate}
            onIntroTextChange={setIntroText}
            onAudienceSummaryTemplateChange={setAudienceSummaryTemplate}
            onOutroTextChange={setOutroText}
            onLayoutChange={setLayout}
            onOverrideInviteLinksChange={setOverrideInviteLinks}
            onInviteLinkOverridesChange={setInviteLinkOverrides}
            onExcludedProductNamesChange={setExcludedProductNames}
            onViewProductNamesChange={(names) => {
              setViewProductNames(names);
              setLayout((current) => ({
                ...current,
                showProductViews: names.length > 0,
              }));
            }}
            onShowTotalViewsChange={setShowTotalViews}
            onViewsEmojiChange={setViewsEmoji}
            onTotalViewsLabelChange={setTotalViewsLabel}
            onViewsRoundingChange={setViewsRounding}
            onPriceRoundingChange={setPriceRounding}
            onPriceModeChange={setPriceMode}
            onProductNameOverridesChange={setProductNameOverrides}
            onBundleOfferEnabledChange={setBundleOfferEnabled}
            onBundleDiscountPercentChange={setBundleDiscountPercent}
            onBundleBasePriceOverridesChange={setBundleBasePriceOverrides}
            onBundleOfferTemplateChange={setBundleOfferTemplate}
          />
          {activeSection === "prices" ? (
            <div className="grid gap-3 rounded-xl border border-neutral-800 bg-neutral-950/50 p-3 sm:grid-cols-2">
              <FormField label={say("messageTemplates.prices.currency")}>
                <Input
                  value={priceCurrency}
                  maxLength={8}
                  onChange={(event) =>
                    setPriceCurrency(event.target.value.trimStart())
                  }
                  placeholder={tx("UAH")}
                />
              </FormField>
              <FormField label={say("messageTemplates.prices.target")}>
                <CurrencyAmountInput
                  currency={priceCurrency || "UAH"}
                  inputMode="decimal"
                  value={targetTotal}
                  onChange={(event) =>
                    setTargetTotal(
                      event.target.value
                        .replace(/[^\d.,]/g, "")
                        .replace(",", "."),
                    )
                  }
                  placeholder="1150"
                />
                {look.targetTotalHint(targetTotal, priceCurrency)}
              </FormField>
            </div>
          ) : null}
          {sourceQuery.data?.channels.some(
            (channel) => !channel.inviteLinks.length,
          ) ? (
            <p className="text-sm text-amber-300">
              {say("messageTemplates.editor.noInviteLink")}
            </p>
          ) : null}
          {sendError ? (
            <p className="text-sm text-rose-300">{sendError}</p>
          ) : null}
          {save.isError ? (
            <p className="text-sm text-rose-300">
              {say("messageTemplates.editor.saveFailed")}
            </p>
          ) : null}
        </Card>
        <div className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-4">
          {sourceQuery.isFetching ? (
            <TelegramChannelMessageTemplatePreviewSkeleton />
          ) : sourceQuery.isError ? (
            <ErrorState text={say("messageTemplates.editor.previewFailed")} />
          ) : stableSourceIds.length ? (
            <TelegramPostPreview
              channelTitle={title.trim() || say("messageTemplates.editor.previewName")}
              text={renderedText}
              imageUrls={[]}
              customEmojiPacks={channelAvatarEmojiPacks.data?.packs ?? []}
            />
          ) : (
            <Card className="text-sm text-neutral-400">
              {say("messageTemplates.editor.previewEmpty")}
            </Card>
          )}
          {footerHost === undefined ? (
            <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-neutral-800 bg-neutral-900/95 py-3 backdrop-blur-sm">
              {actions}
            </div>
          ) : null}
        </div>
      </div>
      {footerHost ? createPortal(actions, footerHost) : null}
    </div>
  );
}
