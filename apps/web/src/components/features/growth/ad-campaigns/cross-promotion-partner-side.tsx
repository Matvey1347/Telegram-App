"use client";

import { FormSectionNumber } from "../form-section-number";
import { useEffect, useRef } from "react";
import { Bot, ChevronDown, Plus, Send, Trash2 } from "lucide-react";
import type {
  CrossPromotionTargetInput,
  TelegramAdvertiser,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import type {
  Promo,
  TelegramChannel,
  TelegramInviteLinkOption,
} from "@/lib/api";
import {
  Button,
  CustomSelect,
  FormField,
} from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { MutualPromotionPostComposer } from "./mutual-promotion/mutual-promotion-post-composer";
import { CrossPromotionTargetEditor } from "./cross-promotion-target-editor";
import { CrmClientField } from "../crm/crm-client-field";
import { useUiText } from "@/i18n/ui-text";

type FlowStatus = "idle" | "working" | "waiting" | "done";

export function CrossPromotionPartnerSide({
  inviteLinkTitle,
  expanded,
  onExpandedChange,
  showPartnerIdentity = true,
  channels,
  ownChannels,
  partnerAdvertiserId,
  partnerClient,
  partnerContact,
  onPartnerContactChange,
  onPartnerTelegramChange,
  onPartnerAdvertiserChange,
  onSearchAdvertisers,
  targets,
  onTargetsChange,
  onAddTarget,
  onResolved,
  outboundMode,
  onOutboundModeChange,
  outboundPost,
  onOutboundPostChange,
  botConnected,
  importStatus,
  sendStatus,
  onImportPost,
  onSendPost,
  promoReady,
  showValidationErrors = false,
  hasPendingPartnerDebt = false,
}: {
  inviteLinkTitle?: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  showPartnerIdentity?: boolean;
  channels: TelegramChannel[];
  ownChannels: TelegramChannel[];
  partnerAdvertiserId: string | null;
  partnerClient?: {
    id: string;
    displayName: string;
    telegramUsername?: string | null;
    photoUrl?: string | null;
  } | null;
  partnerContact: string;
  onPartnerContactChange: (value: string) => void;
  onPartnerTelegramChange: (value: string) => void;
  onPartnerAdvertiserChange: (advertiser: TelegramAdvertiser | null) => void;
  onSearchAdvertisers: (query: string) => Promise<TelegramAdvertiser[]>;
  targets: CrossPromotionTargetInput[];
  onTargetsChange: (targets: CrossPromotionTargetInput[], automatic?: boolean) => void;
  onAddTarget?: (automatic?: boolean) => void;
  onResolved: (
    channelId: string,
    value: { promo?: Promo; inviteLink?: TelegramInviteLinkOption },
  ) => void;
  outboundMode: "PROMO" | "CUSTOM";
  onOutboundModeChange: (value: "PROMO" | "CUSTOM") => void;
  outboundPost: TelegramSystemBotPostDraft;
  onOutboundPostChange: (post: TelegramSystemBotPostDraft) => void;
  botConnected: boolean;
  importStatus: FlowStatus;
  sendStatus: FlowStatus;
  onImportPost: () => void;
  onSendPost: (targetIndex: number) => void;
  promoReady: boolean;
  showValidationErrors?: boolean;
  hasPendingPartnerDebt?: boolean;
}) {
  const tx = useUiText();
  const channelOptions = (items: TelegramChannel[]) =>
    items.map((channel) => ({
      value: channel.id,
      label: channel.username
        ? `${channel.title} · @${channel.username}`
        : channel.title,
      selectedLabel: channel.title,
      iconUrl: channel.photoUrl,
      iconFallback: channel.title,
    }));

  const autoAddedTarget = useRef(false);
  useEffect(() => {
    if (!expanded) {
      autoAddedTarget.current = false;
      return;
    }
    if (targets.length) {
      autoAddedTarget.current = true;
      return;
    }
    if (!ownChannels.length || autoAddedTarget.current || hasPendingPartnerDebt) return;
    autoAddedTarget.current = true;
    onAddTarget?.(true);
  }, [expanded, hasPendingPartnerDebt, onAddTarget, ownChannels.length, targets.length]);

  return (
    <section className="space-y-4 border-y border-emerald-900/70 py-4 sm:rounded-xl sm:border sm:bg-emerald-950/10 sm:p-4">
      <button
        type="button"
        className="flex w-full items-start justify-between gap-3 text-left"
        aria-expanded={expanded}
        onClick={() => onExpandedChange(!expanded)}
      >
        <span className="flex min-w-0 items-center gap-3">
          <FormSectionNumber>3</FormSectionNumber>
          <span>
            <span className="block font-semibold text-white">{tx("Partner side")}</span>
          </span>
        </span>
        <ChevronDown
          size={18}
          className={`mt-0.5 shrink-0 text-neutral-400 transition-transform ${
            expanded ? "" : "-rotate-90"
          }`}
        />
      </button>
      {expanded ? (
        <>
          {showPartnerIdentity ? (
            <div className="grid items-end gap-3">
              <CrmClientField
                contact={partnerContact}
                selectedAdvertiserId={partnerAdvertiserId}
                selectedClient={partnerClient}
                onContactChange={onPartnerContactChange}
                onTelegramChange={onPartnerTelegramChange}
                onSelect={onPartnerAdvertiserChange}
                onSearchAdvertisers={onSearchAdvertisers}
              />
            </div>
          ) : null}
          {targets.length ? (
            <>
              <div className="grid min-w-0 grid-cols-1 gap-3">
                {targets.map((target, index) => {
                  const channel = channels.find(
                    (item) => item.id === target.telegramChannelId,
                  );
                  if (!channel) return null;
                  return (
                    <section
                      key={target.clientId ?? `${channel.id}-${index}`}
                      className="min-w-0 space-y-3 border-t border-neutral-800 pt-3 sm:rounded-xl sm:border sm:bg-neutral-950/55 sm:p-3"
                    >
                      <div className="grid min-w-0 grid-cols-1 items-end gap-3 [&>*]:min-w-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                        <FormField label={tx("My channel being promoted")} required>
                          <CustomSelect
                            value={target.telegramChannelId}
                            onChange={(telegramChannelId) =>
                              onTargetsChange(
                                targets.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? {
                                        clientId: item.clientId,
                                        telegramChannelId,
                                        promoId:
                                          outboundMode === "CUSTOM" ? null : "",
                                        inviteLinkId: "",
                                      }
                                    : item,
                                ),
                              )
                            }
                            placeholder={tx("Select my channel")}
                            options={channelOptions(ownChannels)}
                          />
                        </FormField>
                        <FormField label={tx("My promo source")} required>
                          <div className="flex min-h-[42px] min-w-0 items-center rounded-lg border border-neutral-700 bg-neutral-950 px-1 [&>div]:min-w-0 [&>div]:shrink [&_button]:h-auto [&_button]:min-h-6 [&_button]:whitespace-normal sm:px-2">
                            <SegmentedControl
                              value={outboundMode}
                              onChange={onOutboundModeChange}
                              ariaLabel={tx("My promo source for placement {index}", { index: index + 1 })}
                              options={[
                                { value: "PROMO", label: tx("Saved promo") },
                                { value: "CUSTOM", label: tx("Custom post") },
                              ]}
                            />
                          </div>
                        </FormField>
                        {targets.length > 1 ? (
                          <Button
                            type="button"
                            variant="danger"
                            aria-label={tx("Remove promo placement {index}", { index: index + 1 })}
                            onClick={() =>
                              onTargetsChange(
                                targets.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              )
                            }
                          >
                            <Trash2 size={16} />
                          </Button>
                        ) : null}
                      </div>
                      <CrossPromotionTargetEditor
                        inviteLinkTitle={inviteLinkTitle}
                        channel={channel}
                        value={target}
                        showPromo={outboundMode === "PROMO"}
                        showChannelIdentity={false}
                        framed={false}
                        trailing={
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={
                              !botConnected ||
                              sendStatus === "working" ||
                              !target.inviteLinkId ||
                              (outboundMode === "PROMO" && !target.promoId) ||
                              (outboundMode === "CUSTOM" && !promoReady)
                            }
                            onClick={() => onSendPost(index)}
                          >
                            <Send size={15} />{" "}
                            {sendStatus === "working"
                              ? tx("Sending…")
                              : sendStatus === "done"
                                ? tx("✅ Sent to bot")
                                : tx("Send to bot")}
                          </Button>
                        }
                        onChange={(next, automatic) =>
                          onTargetsChange(
                            targets.map((item, itemIndex) =>
                              itemIndex === index ? next : item,
                            ),
                            automatic,
                          )
                        }
                        onResolved={(value) =>
                          onResolved(target.clientId ?? `target:${index}`, value)
                        }
                      />
                    </section>
                  );
                })}
              </div>
              {outboundMode === "CUSTOM" ? (
                <section className="min-w-0 space-y-3 border-t border-neutral-800 pt-3 sm:rounded-xl sm:border sm:bg-neutral-950/55 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-white">
                        {tx("My custom promo")}
                      </h4>
                    </div>
                    <Button
                      type="button"
                      disabled={
                        !botConnected ||
                        importStatus === "working" ||
                        importStatus === "waiting"
                      }
                      onClick={onImportPost}
                    >
                      <Bot size={15} />{" "}
                      {importStatus === "working"
                        ? tx("Loading…")
                        : importStatus === "waiting"
                          ? tx("Waiting for bot…")
                          : importStatus === "done"
                            ? tx("✅ Imported from bot")
                            : tx("Import from bot")}
                    </Button>
                  </div>
                  <MutualPromotionPostComposer
                    draft={outboundPost}
                    channelTitle={
                      channels.find(
                        (channel) =>
                          channel.id === targets[0]?.telegramChannelId,
                      )?.title ?? tx("Promoted channel")
                    }
                    channelPhotoUrl={
                      channels.find(
                        (channel) =>
                          channel.id === targets[0]?.telegramChannelId,
                      )?.photoUrl
                    }
                    channelId={targets[0]?.telegramChannelId}
                    onChange={onOutboundPostChange}
                  />
                </section>
              ) : null}
            </>
          ) : null}
          <div className="flex">
            <Button
              type="button"
              disabled={!ownChannels.length}
              onClick={() => onAddTarget?.()}
            >
              <Plus size={15} /> {tx("Add promo placement")}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
