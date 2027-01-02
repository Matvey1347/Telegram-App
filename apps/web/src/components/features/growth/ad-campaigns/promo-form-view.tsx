"use client";

import { BriefcaseBusiness, Megaphone, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ResolvedEmoji } from "@telegram-system/shared";
import type { Icon, Promo, TelegramChannel } from "@/lib/api";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { IconPicker } from "@/components/icons/icon-picker";
import { PostBotAction, PromotionPostEntry } from "./promotion-post-entry";
import {
  Button,
  Card,
  CustomSelect,
  FormError,
  FormField,
  Input,
} from "@/components/ui/primitives";
import { DraftModalScaffold } from "@/components/ui/draft-modal-scaffold";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import type { WorkspaceFormDraft } from "@/hooks/use-workspace-modal-drafts";
import type { ReusablePromoPost } from "./promo-invite-template";
import {
  hasPromoPostContent,
  type PromoClient,
  type PromoModalDraft,
} from "./promo-form-model";
import { CrmClientField } from "../crm/crm-client-field";
import { telegramAdSalesApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppearance } from "@/providers/appearance-provider";
import type { TranslationKey } from "@/i18n/catalog";

const searchClients = (query: string) =>
  telegramAdSalesApi.searchAdvertisers({ q: query, limit: 20 });
const loadLeadClients = () =>
  telegramAdSalesApi.searchAdvertisers({ q: "", limit: 20, manualSalesStatus: "LEADS" });
import { PromoLinkReplace } from "./promo-link-replace";
import { PromoBatchHint, PromoBatchProgress, PromoBatchSwitch } from "./promo-batch";
import type { PromoBatch } from "./use-promo-batch";
import { PromoPostEditorSection } from "./promo-post-editor-section";
import { PromoLeadTypesField } from "./promo-lead-types-field";

type FlowStatus = "idle" | "working" | "waiting" | "done";
export type PromoCategory = "own" | "client" | "leads";

export function PromoFormView(props: {
  open: boolean;
  modalTitle: string;
  botAds?: boolean;
  saving?: boolean;
  initial?: Promo;
  batch: PromoBatch;
  channels: TelegramChannel[];
  pendingDrafts: WorkspaceFormDraft<PromoModalDraft>[];
  iconId: string | null;
  icon: Icon | ResolvedEmoji | null;
  assignedMemberId: string | null;
  channelId: string;
  client: PromoClient | null;
  onClientPick: (client: PromoClient | null) => void;
  isClient: boolean;
  isLeads: boolean;
  leadTypes: string[];
  onLeadTypesChange: (types: string[]) => void;
  /** The post in the new design; the classic one keeps its own section. */
  postChoice?: ReactNode;
  post: ReusablePromoPost;
  renderedPost: ReusablePromoPost;
  selectedChannel?: TelegramChannel;
  postEditorExpanded: boolean;
  botConnected: boolean;
  botConnectionLoading: boolean;
  importStatus: FlowStatus;
  sendStatus: FlowStatus;
  dots: number;
  botError?: string;
  error: string;
  onClose: () => void;
  onContinueDraft: (draft: WorkspaceFormDraft<PromoModalDraft>) => void;
  onDeleteDraft: (draft: WorkspaceFormDraft<PromoModalDraft>) => void;
  onCreateDraft: () => void;
  onIconChange: (
    id: string | null,
    presentation?: ResolvedEmoji | null,
  ) => void;
  onTitleChange: (value: string) => void;
  onChannelChange: (value: string) => void;
  onMemberChange: (value: string | null) => void;
  onCategoryChange: (value: PromoCategory) => void;
  onToggleEditor: () => void;
  onImport: () => void;
  onPreviewTextChange: (text: string) => void;
  onPostChange: (post: ReusablePromoPost) => void;
  onSend: () => void;
  onSubmit: () => void;
  titleValue: string;
}) {
  const p = props;
  const v2 = useAppearance().appearance.design === "v2";
  const [iconPending, setIconPending] = useState(false);
  const i18n = useOptionalI18n();
  const tr = (key: TranslationKey, fallback: string) =>
    {
    const message = i18n?.t(key);
    return message && message !== key ? message : fallback;
  };
  const leads = v2 && !p.botAds && p.isLeads;
  // A leads creative is for somebody: a type of audience or one client.
  const unaddressed = leads && !p.client && !p.leadTypes.length;
  const Panel = v2 ? "div" : Card;
  return (
    <DraftModalScaffold
      open={p.open}
      onClose={p.onClose}
      title={p.modalTitle}
      titleIcon={featureModalIcon("promo")}
      size="xl"
      loading={Boolean(p.saving) || p.sendStatus === "working"}
      drafts={p.initial || p.batch.stage !== "form" ? [] : p.pendingDrafts.map((draft) => draft.preview?.title === "Untitled promo" ? { ...draft, preview: { ...draft.preview, title: tr("ads.promo_draft_unfinished", "Unfinished promo") } } : draft)}
      draftPickerRu={i18n?.locale === "ru"}
      draftTitleFor={(draft) => draft.title.trim() || tr("ads.promo_draft_unfinished", "Unfinished promo")}
      onContinueDraft={p.onContinueDraft}
      onDeleteDraft={p.onDeleteDraft}
      onCreateDraft={p.onCreateDraft}
    >
      {p.batch.stage !== "form" ? <PromoBatchProgress batch={p.batch} onClose={p.onClose} /> : <Panel className="space-y-3">
        {p.batch.available ? <PromoBatchSwitch batch={p.batch} /> : null}
        {v2 ? <IconNameField label={tr("ads.promo_field_title", "Internal title")}
          picker={{ iconId: p.iconId, icon: p.icon, onChange: p.onIconChange, onPendingChange: setIconPending, buttonLabel: tr("ads.promo_emoji_add", "Add emoji") }}
          input={{ required: true, value: p.titleValue, onChange: (event) => p.onTitleChange(event.target.value) }}
        /> : <div className="grid min-w-0 gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
          <FormField label={tr("ads.promo_field_emoji", "Emoji")}>
            <IconPicker
              compact
              iconId={p.iconId}
              icon={p.icon}
              onChange={p.onIconChange}
              onPendingChange={setIconPending}
              buttonLabel={tr("ads.promo_emoji_add", "Add emoji")}
              iconOnly
            />
          </FormField>
          <FormField label={tr("ads.promo_field_title", "Internal title")} required>
            <Input
              value={p.titleValue}
              onChange={(event) => p.onTitleChange(event.target.value)}
              placeholder={tr("ads.promo_title_placeholder", "Promo title")}
            />
          </FormField>
        </div>}
        {v2 && !p.botAds && p.initial?.createdByUser?.name?.trim() ? (
          <p className="text-xs text-neutral-400">
            {tr("ads.promo_created_by", "Created by")}{" "}
            <span className="font-medium text-neutral-200">
              {p.initial.createdByUser.name.trim()}
            </span>
          </p>
        ) : null}
        {!p.botAds ? (
          <>
            <div className={leads ? "grid min-w-0 items-start gap-3 sm:grid-cols-2" : "grid gap-3"}>
              {v2 && (p.isClient || p.isLeads) ? (
                  <CrmClientField
                    existingOnly={{
                      fieldLabel: p.isLeads
                        ? tr("ads.promo_pinned_client", "Only for one client")
                        : tr("ads.promo_field_client", "Client"),
                      emptyLabel: tr("ads.promo_no_client", "No client"),
                      loadDefaultClients: p.isLeads ? loadLeadClients : undefined,
                      searchPlaceholder: tr(
                        "ads.promo_client_search",
                        "Search clients",
                      ),
                      hint: tr(
                        "ads.promo_client_hint",
                        "Optional. Type at least 2 characters to search.",
                      ),
                      searchingLabel: tr(
                        "ads.promo_client_searching",
                        "Searching clients…",
                      ),
                    }}
                    contact=""
                    selectedAdvertiserId={p.client?.id ?? null}
                    selectedClient={p.client}
                    onContactChange={() => undefined}
                    onTelegramChange={() => undefined}
                    onSearchAdvertisers={searchClients}
                    onSelect={(advertiser) =>
                      p.onClientPick(
                        advertiser
                          ? {
                              id: advertiser.id,
                              displayName: advertiser.displayName,
                              photoUrl:
                                advertiser.photoUrl ??
                                (advertiser.id === p.client?.id
                                  ? p.client.photoUrl
                                  : null),
                            }
                          : null,
                      )
                    }
                  />
              ) : (
                <FormField label={tr("ads.promo_field_channel", "Channel")}>
                  <CustomSelect
                    value={p.channelId}
                    onChange={p.onChannelChange}
                    placeholder={tr("ads.promo_no_channel", "No channel")}
                    options={[
                      {
                        value: "",
                        label: tr("ads.promo_no_channel", "No channel"),
                      },
                      ...p.channels.map((channel) => ({
                        value: channel.id,
                        label: channel.title,
                        iconUrl: channel.photoUrl,
                        iconFallback: channel.title,
                      })),
                    ]}
                  />
                </FormField>
              )}
              {leads ? (
                <PromoLeadTypesField
                  value={p.leadTypes}
                  onChange={p.onLeadTypesChange}
                />
              ) : null}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <FormField label={tr("ads.promo_field_member", "Member")}>
                <MemberSelect
                  unassignedLabel={tr("ads.promo_member_unassigned", "Unassigned")}
                  value={p.assignedMemberId}
                  onChange={p.onMemberChange}
                  defaultToCurrent={!p.initial}
                />
              </FormField>
              <FormField label={tr("ads.promo_field_category", "Category")}>
                <CustomSelect
                  value={leads ? "leads" : p.isClient ? "client" : "own"}
                  onChange={(value) =>
                    p.onCategoryChange(value as PromoCategory)
                  }
                  options={[
                    {
                      value: "own",
                      label: tr("ads.promo_category_own", "Own promo"),
                      icon: (
                        <Megaphone
                          size={16}
                          aria-hidden
                          data-testid="promo-category-own-icon"
                          className="shrink-0 text-emerald-300"
                        />
                      ),
                    },
                    {
                      value: "client",
                      label: tr("ads.promo_category_client", "Client"),
                      icon: (
                        <BriefcaseBusiness
                          size={16}
                          aria-hidden
                          data-testid="promo-category-client-icon"
                          className="shrink-0 text-sky-300"
                        />
                      ),
                    },
                    ...(v2
                      ? [
                          {
                            value: "leads",
                            label: tr("ads.promo_category_leads", "Leads"),
                            icon: (
                              <UserPlus
                                size={16}
                                aria-hidden
                                className="shrink-0 text-amber-300"
                              />
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              </FormField>
            </div>
          </>
        ) : null}
        {p.batch.on ? <PromoBatchHint batch={p.batch} title={p.titleValue} connected={p.botConnected} loading={p.botConnectionLoading} /> : p.postChoice ?? <PromoPostEditorSection
          expanded={p.postEditorExpanded}
          hasContent={hasPromoPostContent(p.post)}
          connected={p.botConnected}
          connectionLoading={p.botConnectionLoading}
          importStatus={p.importStatus}
          sendStatus={p.sendStatus}
          dots={p.dots}
          error={p.botError}
          onImport={p.onImport}
          onSend={p.onSend}
          onToggleEditor={p.onToggleEditor}
        >
          <div className="space-y-3">
            <PromotionPostEntry
              mode="edit"
              draft={{
                title: p.titleValue,
                ...p.post,
                plainText: p.post.plainText ?? undefined,
                formattedHtml: p.post.formattedHtml ?? undefined,
              }}
              previewDraft={{
                title: p.titleValue,
                ...p.renderedPost,
                plainText: p.renderedPost.plainText ?? undefined,
                formattedHtml: p.renderedPost.formattedHtml ?? undefined,
              }}
              channelTitle={p.selectedChannel?.title || tr("ads.promo_preview_channel", "Telegram channel")}
              channelPhotoUrl={p.selectedChannel?.photoUrl}
              channelId={p.channelId || undefined}
              onPreviewTextChange={p.onPreviewTextChange}
              onChange={(draft) => p.onPostChange(draft)}
            />
            <PromoLinkReplace post={p.post} onChange={p.onPostChange} />
            <div className="flex flex-wrap justify-end gap-2">
              <PostBotAction
                action="send"
                onClick={p.onSend}
                disabled={
                  !p.botConnected ||
                  p.sendStatus === "working" ||
                  !hasPromoPostContent(p.post)
                }
              >
                {p.sendStatus === "working"
                  ? tr("ads.promo_send_working", "Sending…")
                  : p.sendStatus === "done"
                    ? tr("ads.promo_send_done", "✅ Sent to bot")
                    : tr("ads.promo_send_expanded", "Send promo to bot")}
              </PostBotAction>
            </div>
          </div>
        </PromoPostEditorSection>}
        {p.error ? <FormError message={p.error} /> : null}
        <fieldset disabled={p.sendStatus === "working"} className="contents">
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={p.onClose}>
              {tr("ads.promo_cancel", "Cancel")}
            </Button>
            <Button
              type="button"
              loading={Boolean(p.saving) || p.batch.starting}
              disabled={!p.titleValue.trim() || unaddressed || iconPending || (p.batch.on && !p.botConnected)}
              onClick={p.onSubmit}
            >
              {p.batch.on ? tr("ads.promo_batch_start", "Forward posts to the bot") : p.initial ? tr("ads.promo_save", "Save promo") : tr("ads.promo_create", "Create promo")}
            </Button>
          </div>
        </fieldset>
      </Panel>}
    </DraftModalScaffold>
  );
}
