import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type {
  TelegramChannelMessageTemplatePayload,
  TelegramMessageTemplatePriceRounding,
  TelegramMessageTemplateViewsRounding,
  TelegramMessageTemplateGroupMode,
} from "@telegram-system/shared";
import {
  telegramChannelsApi,
  type TelegramChannel,
  type TelegramChannelNetwork,
} from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { CustomSelect, FormField, Input } from "@/components/ui/primitives";
import { TelegramMessageTemplateInviteLinkSelect } from "./telegram-message-template-invite-link-select";
import type { telegramChannelMessageTemplatesApi } from "@/lib/features/telegram/telegram-channel-message-templates-api";
import { TelegramChannelScopeSelector } from "./telegram-channel-scope-selector";
import type { readTelegramChannelMessageTemplateLayout } from "./telegram-channel-message-template-format";
import type { TelegramChannelMessageTemplatePriceMode } from "./telegram-channel-message-template-format";
import type { TelegramChannelMessageTemplateEditorSection } from "./telegram-channel-message-template-editor-tabs";
import { TelegramChannelMessageTemplateLayoutOptions } from "./telegram-channel-message-template-layout-options";
import { TelegramChannelMessageTemplatePriceOptions } from "./telegram-channel-message-template-price-options";
import { TelegramChannelMessageTemplateOrder } from "./telegram-channel-message-template-order";
import { TelegramTextEditor } from "./telegram-text-editor";
import { TelegramCustomEmojiPickerModal } from "./telegram-custom-emoji-picker-modal";
import { TelegramCustomEmojiPacksModal } from "./telegram-custom-emoji-packs-modal";
import { resolveTemplateInviteLink } from "./telegram-channel-message-template-format";
import { customEmojiToken } from "./telegram-custom-emoji";
import { useMessageTemplateText } from "./use-message-template-text";
import { ViewsEmojiV2 } from "./v2/views-emoji-v2";

type Layout = ReturnType<typeof readTelegramChannelMessageTemplateLayout>;
type SourceChannels = Awaited<
  ReturnType<typeof telegramChannelMessageTemplatesApi.source>
>["channels"];

const displayEmoji = (value: string) =>
  value.match(/^!\[([^\]\n]*)\]\(tg:\/\/emoji\?id=\d+\)$/)?.[1] || value;

export function TelegramChannelMessageTemplateSettings({
  section,
  channels,
  networks,
  mode,
  networkId,
  channelIds,
  groupChannels,
  groupMode,
  channelGroupLabels,
  channelGroupHeaderTemplate,
  introText,
  audienceSummaryTemplate,
  outroText,
  layout,
  overrideInviteLinks,
  inviteLinkOverrides,
  sourceChannels,
  availableProductNames,
  viewProductNames,
  showTotalViews,
  viewsEmoji,
  totalViewsLabel,
  viewsRounding,
  excludedProductNames,
  priceRounding,
  priceMode,
  productNameOverrides,
  bundleOfferEnabled,
  bundleDiscountPercent,
  bundleBasePriceOverrides,
  bundleOfferTemplate,
  onModeChange,
  onNetworkChange,
  onChannelsChange,
  onOrderChange,
  onGroupChannelsChange,
  onGroupModeChange,
  onChannelGroupLabelsChange,
  onChannelGroupHeaderTemplateChange,
  onIntroTextChange,
  onAudienceSummaryTemplateChange,
  onOutroTextChange,
  onLayoutChange,
  onOverrideInviteLinksChange,
  onInviteLinkOverridesChange,
  onExcludedProductNamesChange,
  onViewProductNamesChange,
  onShowTotalViewsChange,
  onViewsEmojiChange,
  onTotalViewsLabelChange,
  onViewsRoundingChange,
  onPriceRoundingChange,
  onPriceModeChange,
  onProductNameOverridesChange,
  onBundleOfferEnabledChange,
  onBundleDiscountPercentChange,
  onBundleBasePriceOverridesChange,
  onBundleOfferTemplateChange,
}: {
  section: TelegramChannelMessageTemplateEditorSection;
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  mode: "network" | "channels";
  networkId: string;
  channelIds: string[];
  groupChannels: boolean;
  groupMode: TelegramMessageTemplateGroupMode;
  channelGroupLabels: Record<string, string>;
  channelGroupHeaderTemplate: string;
  introText: string;
  audienceSummaryTemplate: string;
  outroText: string;
  layout: Layout;
  overrideInviteLinks: boolean;
  inviteLinkOverrides: TelegramChannelMessageTemplatePayload["inviteLinkOverrides"];
  sourceChannels?: SourceChannels;
  availableProductNames: string[];
  viewProductNames: string[];
  showTotalViews: boolean;
  viewsEmoji: string;
  totalViewsLabel: string;
  viewsRounding: TelegramMessageTemplateViewsRounding;
  excludedProductNames: string[];
  priceRounding: TelegramMessageTemplatePriceRounding;
  priceMode: TelegramChannelMessageTemplatePriceMode;
  productNameOverrides: NonNullable<
    TelegramChannelMessageTemplatePayload["productNameOverrides"]
  >;
  bundleOfferEnabled: boolean;
  bundleDiscountPercent: number;
  bundleBasePriceOverrides: NonNullable<
    TelegramChannelMessageTemplatePayload["bundleBasePriceOverrides"]
  >;
  bundleOfferTemplate: string;
  onModeChange: (value: "network" | "channels") => void;
  onNetworkChange: (value: string) => void;
  onChannelsChange: (value: string[]) => void;
  onOrderChange: (value: string[]) => void;
  onGroupChannelsChange: (value: boolean) => void;
  onGroupModeChange: (value: TelegramMessageTemplateGroupMode) => void;
  onChannelGroupLabelsChange: (value: Record<string, string>) => void;
  onChannelGroupHeaderTemplateChange: (value: string) => void;
  onIntroTextChange: (value: string) => void;
  onAudienceSummaryTemplateChange: (value: string) => void;
  onOutroTextChange: (value: string) => void;
  onLayoutChange: (value: Layout) => void;
  onOverrideInviteLinksChange: (value: boolean) => void;
  onInviteLinkOverridesChange: (
    value: TelegramChannelMessageTemplatePayload["inviteLinkOverrides"],
  ) => void;
  onExcludedProductNamesChange: (value: string[]) => void;
  onViewProductNamesChange: (value: string[]) => void;
  onShowTotalViewsChange: (value: boolean) => void;
  onViewsEmojiChange: (value: string) => void;
  onTotalViewsLabelChange: (value: string) => void;
  onViewsRoundingChange: (value: TelegramMessageTemplateViewsRounding) => void;
  onPriceRoundingChange: (value: TelegramMessageTemplatePriceRounding) => void;
  onPriceModeChange: (value: TelegramChannelMessageTemplatePriceMode) => void;
  onProductNameOverridesChange: (
    value: NonNullable<
      TelegramChannelMessageTemplatePayload["productNameOverrides"]
    >,
  ) => void;
  onBundleOfferEnabledChange: (value: boolean) => void;
  onBundleDiscountPercentChange: (value: number) => void;
  onBundleBasePriceOverridesChange: (
    value: NonNullable<
      TelegramChannelMessageTemplatePayload["bundleBasePriceOverrides"]
    >,
  ) => void;
  onBundleOfferTemplateChange: (value: string) => void;
}) {
  const { say, v2 } = useMessageTemplateText();
  const [premiumEmojiPickerOpen, setPremiumEmojiPickerOpen] = useState(false);
  const [premiumEmojiRequested, setPremiumEmojiRequested] = useState(false);
  const [premiumEmojiPacksOpen, setPremiumEmojiPacksOpen] = useState(false);
  const premiumEmojiPacks = useQuery({
    queryKey: workspaceKeys.telegramCustomEmojiPacks(),
    queryFn: () => telegramChannelsApi.customEmojiPacks(),
    enabled:
      premiumEmojiPacksOpen ||
      (premiumEmojiPickerOpen && premiumEmojiRequested),
    staleTime: 5 * 60_000,
  });
  const updateProductNameOverride = (name: string, nextValue: string) => {
    const next = { ...productNameOverrides };
    if (nextValue) next[name] = nextValue;
    else delete next[name];
    onProductNameOverridesChange(next);
  };

  if (section === "text") {
    return (
      <div className="space-y-4">
        <FormField label={say("messageTemplates.text.before")}>
          <TelegramTextEditor
            value={introText}
            onChange={onIntroTextChange}
            placeholder={
              v2
                ? say("messageTemplates.text.beforePlaceholder")
                : "Optional opening text for the whole message. Use {{total_subscribers}} for the rounded channel total."
            }
            rows={7}
            enableCustomEmoji
          />
          <p className="mt-1.5 text-xs text-neutral-400">
            {v2 ? (
              say("messageTemplates.text.totalHint", {
                total: "{{total_subscribers}}",
              })
            ) : (
              <>
                {"{{total_subscribers}}"} is the total number of readers across
                all selected channels, rounded down to hundreds. This text
                touches the channel list by default; add line breaks here when
                you want space before the first channel.
              </>
            )}
          </p>
        </FormField>
        <FormField label={say("messageTemplates.text.after")}>
          <TelegramTextEditor
            value={outroText}
            onChange={onOutroTextChange}
            placeholder={
              v2
                ? say("messageTemplates.text.afterPlaceholder")
                : "Optional closing text for the whole message"
            }
            rows={7}
            enableCustomEmoji
          />
          {v2 ? null : (
            <p className="mt-1.5 text-xs text-neutral-400">
              Add line breaks here when you want space after the list or package
              offer.
            </p>
          )}
        </FormField>
      </div>
    );
  }
  if (section === "details") {
    return (
      <div className="space-y-4">
        <TelegramChannelScopeSelector
          mode={mode}
          selectedNetworkId={networkId}
          selectedChannelIds={channelIds}
          networks={networks}
          channels={channels}
          onModeChange={onModeChange}
          onNetworkChange={onNetworkChange}
          onChannelsChange={onChannelsChange}
          label={say("messageTemplates.channels.generateFor")}
          modeAriaLabel={say("messageTemplates.channels.source")}
          networkLabel={say("messageTemplates.channels.network")}
          channelsLabel={say("messageTemplates.channels.channels")}
          channelsPlaceholder={say("messageTemplates.channels.choose")}
          networkPlaceholder={say("messageTemplates.channels.chooseNetwork")}
        />
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-neutral-800 bg-neutral-950/50 p-3">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-blue-500"
            checked={layout.separateChannels}
            onChange={(event) =>
              onLayoutChange({
                ...layout,
                separateChannels: event.target.checked,
              })
            }
          />
          <span>
            <span className="block text-sm font-medium text-white">
              {say("messageTemplates.channels.blankLine")}
            </span>
            {v2 ? null : (
              <span className="block text-xs text-neutral-400">
                Turn this off to render channel entries without an extra gap.
              </span>
            )}
          </span>
        </label>
        {sourceChannels?.length ? (
          <TelegramChannelMessageTemplateOrder
            channels={sourceChannels}
            groupChannels={groupChannels}
            groupMode={groupMode}
            groupLabels={channelGroupLabels}
            groupHeaderTemplate={channelGroupHeaderTemplate}
            onOrderChange={onOrderChange}
            onGroupChannelsChange={onGroupChannelsChange}
            onGroupModeChange={onGroupModeChange}
            onGroupLabelsChange={onChannelGroupLabelsChange}
            onGroupHeaderTemplateChange={onChannelGroupHeaderTemplateChange}
          />
        ) : null}
      </div>
    );
  }

  if (section === "channel") {
    return (
      <div className="space-y-4">
        <div>
          <h3
            className={`text-sm font-medium text-white ${v2 ? "mb-3" : ""}`}
          >
            {say("messageTemplates.info.include")}
          </h3>
          {v2 ? null : (
            <p className="mb-3 mt-0.5 text-xs text-neutral-400">
              Build every channel heading with switches instead of template
              code.
            </p>
          )}
          <TelegramChannelMessageTemplateLayoutOptions
            value={layout}
            onChange={onLayoutChange}
          />
        </div>
        <div className="rounded-xl border border-neutral-800 bg-neutral-950/50 p-3">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 accent-blue-500"
              checked={overrideInviteLinks}
              onChange={(event) =>
                onOverrideInviteLinksChange(event.target.checked)
              }
            />
            <span>
              <span className="block text-sm font-medium text-white">
                {say("messageTemplates.info.ownLinks")}
              </span>
              {v2 ? null : (
                <span className="block text-xs text-neutral-400">
                  By default, templates use each channel’s public invite link.
                </span>
              )}
            </span>
          </label>
          {overrideInviteLinks && sourceChannels?.length ? (
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              {sourceChannels.map((channel) => (
                <FormField key={channel.id} label={channel.title}>
                  <TelegramMessageTemplateInviteLinkSelect
                    channelId={channel.id}
                    links={channel.inviteLinks}
                    value={
                      resolveTemplateInviteLink(
                        channel,
                        inviteLinkOverrides[channel.id],
                      )?.id ?? ""
                    }
                    onChange={(linkId) =>
                      onInviteLinkOverridesChange({
                        ...inviteLinkOverrides,
                        [channel.id]: linkId,
                      })
                    }
                  />
                </FormField>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (section === "views") {
    return (
      <>
        <div className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-950/50 p-3">
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-800 bg-neutral-900 p-3">
            <input
              type="checkbox"
              aria-label={say("messageTemplates.views.showTotal")}
              className="mt-0.5 h-4 w-4 accent-blue-500"
              checked={showTotalViews}
              onChange={(event) => onShowTotalViewsChange(event.target.checked)}
            />
            <span>
              <span className="block text-sm font-medium text-white">
                {say("messageTemplates.views.total")}
              </span>
              {v2 ? null : (
                <span className="block text-xs text-neutral-400">
                  Show estimated totals for each selected format below the
                  channel list.
                </span>
              )}
            </span>
          </label>
          <div
            className={
              v2
                ? "grid grid-cols-[auto_minmax(0,1fr)] items-end gap-3"
                : "grid gap-3 sm:grid-cols-2"
            }
          >
            <FormField label={say("messageTemplates.views.emoji")}>
              <button
                type="button"
                aria-label={say("messageTemplates.views.chooseEmoji")}
                title={say("messageTemplates.views.chooseEmoji")}
                onClick={() => setPremiumEmojiPickerOpen(true)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-900 text-lg hover:border-blue-500 hover:bg-neutral-800"
              >
                {v2 ? (
                  <ViewsEmojiV2
                    value={viewsEmoji || "👁"}
                    shown={displayEmoji(viewsEmoji)}
                  />
                ) : (
                  displayEmoji(viewsEmoji || "👁")
                )}
              </button>
            </FormField>
            <FormField label={say("messageTemplates.views.round")}>
              <CustomSelect
                value={viewsRounding}
                onChange={(value) =>
                  onViewsRoundingChange(
                    value as TelegramMessageTemplateViewsRounding,
                  )
                }
                options={[
                  { value: "NONE", label: say("messageTemplates.views.exact") },
                  { value: "NEAREST_10", label: say("messageTemplates.views.round10") },
                  { value: "NEAREST_100", label: say("messageTemplates.views.round100") },
                  { value: "NEAREST_1000", label: say("messageTemplates.views.round1000") },
                ]}
              />
            </FormField>
          </div>
          <FormField label={say("messageTemplates.views.totalLabel")}>
            <Input
              value={totalViewsLabel}
              maxLength={80}
              onChange={(event) => onTotalViewsLabelChange(event.target.value)}
              placeholder={say("messageTemplates.views.total")}
            />
          </FormField>
          <fieldset>
            <legend className="text-sm font-medium text-white">
              {say("messageTemplates.views.formats")}
            </legend>
            {v2 ? null : (
              <p className="mt-0.5 text-xs text-neutral-400">
                Select formats to show their estimated views independently from
                prices.
              </p>
            )}
            <div className="mt-3 space-y-2">
              {availableProductNames.map((name) => {
                const checked = viewProductNames.includes(name);
                return (
                  <div
                    key={name}
                    className="grid gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-2 sm:grid-cols-[auto_minmax(160px,1fr)]"
                  >
                    <label className="flex cursor-pointer items-center gap-2 px-1 text-sm text-neutral-200">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-blue-500"
                        checked={checked}
                        onChange={(event) =>
                          onViewProductNamesChange(
                            event.target.checked
                              ? [...viewProductNames, name]
                              : viewProductNames.filter(
                                  (item) => item !== name,
                                ),
                          )
                        }
                      />
                      {name}
                    </label>
                    <Input
                      aria-label={say("messageTemplates.views.displayName", { name })}
                      value={productNameOverrides[name] || ""}
                      placeholder={say("messageTemplates.views.displayAs", { name })}
                      onChange={(event) =>
                        updateProductNameOverride(name, event.target.value)
                      }
                    />
                  </div>
                );
              })}
              {!availableProductNames.length ? (
                <span className="text-xs text-neutral-500">
                  {say("messageTemplates.views.noFormats")}
                </span>
              ) : null}
            </div>
          </fieldset>
        </div>
        <TelegramCustomEmojiPickerModal
          open={premiumEmojiPickerOpen}
          onClose={() => setPremiumEmojiPickerOpen(false)}
          packs={premiumEmojiPacks.data?.packs || []}
          onSelect={(emoji) => {
            onViewsEmojiChange(customEmojiToken(emoji));
            setPremiumEmojiPickerOpen(false);
          }}
          onSelectStandard={(emoji) => {
            onViewsEmojiChange(emoji);
            setPremiumEmojiPickerOpen(false);
          }}
          onPremiumTabOpen={() => setPremiumEmojiRequested(true)}
          onManage={() => setPremiumEmojiPacksOpen(true)}
          premiumLoading={premiumEmojiPacks.isLoading}
          premiumError={premiumEmojiPacks.isError}
          onRetryPremium={() => void premiumEmojiPacks.refetch()}
          standardTabLabel={say("messageTemplates.views.icons")}
        />
        <TelegramCustomEmojiPacksModal
          open={premiumEmojiPacksOpen}
          onClose={() => setPremiumEmojiPacksOpen(false)}
          packs={premiumEmojiPacks.data?.packs || []}
          onImport={async (input) => {
            await telegramChannelsApi.importCustomEmojiPack(input);
            await premiumEmojiPacks.refetch();
          }}
          onDetach={async (packId) => {
            await telegramChannelsApi.detachCustomEmojiPack(packId);
            await premiumEmojiPacks.refetch();
          }}
          onRefresh={async (packId) => {
            await telegramChannelsApi.refreshCustomEmojiPack(packId);
            await premiumEmojiPacks.refetch();
          }}
        />
      </>
    );
  }
  if (section !== "prices") return null;
  return (
    <TelegramChannelMessageTemplatePriceOptions
      productNames={availableProductNames}
      productCurrencies={Object.fromEntries(
        availableProductNames.map((name) => [
          name,
          [
            ...new Set(
              (sourceChannels ?? []).flatMap((channel) =>
                channel.products
                  .filter((product) => product.name === name)
                  .map((product) => product.currency),
              ),
            ),
          ].join(", "),
        ]),
      )}
      excludedProductNames={excludedProductNames}
      priceRounding={priceRounding}
      priceMode={priceMode}
      productNameOverrides={productNameOverrides}
      bundleOfferEnabled={bundleOfferEnabled}
      bundleDiscountPercent={bundleDiscountPercent}
      bundleBasePriceOverrides={bundleBasePriceOverrides}
      bundleOfferTemplate={bundleOfferTemplate}
      onExcludedProductNamesChange={onExcludedProductNamesChange}
      onPriceRoundingChange={onPriceRoundingChange}
      onPriceModeChange={onPriceModeChange}
      onProductNameOverridesChange={onProductNameOverridesChange}
      onBundleOfferEnabledChange={onBundleOfferEnabledChange}
      onBundleDiscountPercentChange={onBundleDiscountPercentChange}
      onBundleBasePriceOverridesChange={onBundleBasePriceOverridesChange}
      onBundleOfferTemplateChange={onBundleOfferTemplateChange}
    />
  );
}
