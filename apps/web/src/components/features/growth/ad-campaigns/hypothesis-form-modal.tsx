"use client";

import type { ReactNode } from "react";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useQuery } from "@tanstack/react-query";
import type { ResolvedEmoji } from "@telegram-system/shared";
import type { AdCampaign, AdHypothesis, TelegramChannel } from "@/lib/api";
import { adCampaignsApi } from "@/lib/api";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import { IconPicker } from "@/components/icons/icon-picker";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { DraftModalScaffold } from "@/components/ui/draft-modal-scaffold";
import { featureModalIcon } from "@/components/ui/feature-modal-icons";
import {
  Button,
  CustomSelect,
  FormField,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { usePagination } from "@/hooks/use-pagination";
import {
  useWorkspaceModalDrafts,
  type WorkspaceFormDraft,
} from "@/hooks/use-workspace-modal-drafts";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { AdFormSkeleton } from "./ad-form-skeleton";
import { useUiText } from "@/i18n/ui-text";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { StepField } from "@/components/ui/v2/step-parts";

export type HypothesisDraftValues = {
  iconId: string | null;
  telegramChannelId: string;
  assignedMemberId: string | null;
  name: string;
  description: string;
  selectedIds: string[];
};

export function isMeaningfulHypothesisDraft(draft: HypothesisDraftValues) {
  return Boolean(
    draft.name.trim() ||
    draft.iconId ||
    draft.description.trim() ||
    draft.telegramChannelId ||
    draft.selectedIds.length,
  );
}

export function HypothesisFormModal({
  open,
  hypothesis,
  loading = false,
  channels,
  isSubmitting,
  onClose,
  onSubmit,
  renderCampaign,
  v2 = false,
}: {
  open: boolean;
  hypothesis: AdHypothesis | null;
  loading?: boolean;
  channels: TelegramChannel[];
  isSubmitting: boolean;
  v2?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    name: string;
    iconId?: string | null;
    telegramChannelId: string;
    assignedMemberId?: string | null;
    description?: string | null;
    adCampaignIds: string[];
  }) => void | Promise<void>;
  renderCampaign: (
    campaign: AdCampaign,
    checked: boolean,
    onToggle: () => void,
  ) => ReactNode;
}) {
  const tx = useUiText();
  const [iconId, setIconId] = useState<string | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const [draftIconPresentation, setDraftIconPresentation] =
    useState<ResolvedEmoji | null>(null);
  const [telegramChannelId, setTelegramChannelId] = useState("");
  const [assignedMemberId, setAssignedMemberId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [campaignSearch, setCampaignSearch] = useState("");
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState(false);
  const campaignPagination = usePagination({ initialPageSize: 50 });
  const { setPage: setCampaignPage } = campaignPagination;
  const deferredCampaignSearch = useDeferredValue(campaignSearch.trim());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const linkedCampaigns = (
        hypothesis as (AdHypothesis & { campaigns?: AdCampaign[] }) | null
      )?.campaigns;
      setIconId(hypothesis?.iconId || null);
      setIconPending(false);
      setDraftIconPresentation(hypothesis?.iconPresentation ?? null);
      setTelegramChannelId(hypothesis?.telegramChannelId || "");
      setAssignedMemberId(
        hypothesis?.assignedMemberId ?? hypothesis?.assignedMember?.id ?? null,
      );
      setName(hypothesis?.name || "");
      setDescription(hypothesis?.description || "");
      setSelectedIds(linkedCampaigns?.map((campaign) => campaign.id) ?? []);
      setCampaignSearch("");
      setCampaignPage(1);
      setError("");
      setNameError(false);
    });
    return () => {
      cancelled = true;
    };
  }, [hypothesis, open, setCampaignPage]);

  const draftValue = useMemo<HypothesisDraftValues>(
    () => ({
      iconId,
      telegramChannelId,
      assignedMemberId,
      name,
      description,
      selectedIds,
    }),
    [
      assignedMemberId,
      description,
      iconId,
      name,
      selectedIds,
      telegramChannelId,
    ],
  );
  const restoreDraft = useCallback(
    (
      draft: HypothesisDraftValues,
      stored?: WorkspaceFormDraft<HypothesisDraftValues>,
    ) => {
      setIconId(draft.iconId ?? null);
      setDraftIconPresentation(stored?.preview?.icon ?? null);
      setTelegramChannelId(draft.telegramChannelId);
      setAssignedMemberId(draft.assignedMemberId);
      setName(draft.name);
      setDescription(draft.description);
      setSelectedIds(draft.selectedIds);
      setCampaignSearch("");
      setError("");
    },
    [],
  );
  const drafts = useWorkspaceModalDrafts<HypothesisDraftValues>({
    namespace: "ads:hypothesis:draft",
    workspaceId: selectedWorkspaceDraftScope(),
    schemaVersion: 1,
    open,
    enabled: !hypothesis,
    value: draftValue,
    preview: {
      title: name || tx("Untitled hypothesis"),
      icon: draftIconPresentation,
    },
    createInitialValue: () => ({
      iconId: null,
      telegramChannelId: "",
      assignedMemberId: null,
      name: "",
      description: "",
      selectedIds: [],
    }),
    onRestore: restoreDraft,
    isMeaningful: isMeaningfulHypothesisDraft,
  });
  const displayCurrency = useFinanceValuationCurrency();
  const campaignsQuery = useQuery({
    queryKey: [
      "ad-campaigns-hypothesis-form",
      telegramChannelId,
      campaignPagination.page,
      campaignPagination.pageSize,
      deferredCampaignSearch,
      displayCurrency,
    ],
    queryFn: () =>
      adCampaignsApi.listPage({
        telegramChannelId,
        page: campaignPagination.page,
        pageSize: campaignPagination.pageSize,
        search: deferredCampaignSearch || undefined,
        displayCurrency,
      }),
    enabled: open && !loading && Boolean(telegramChannelId),
    placeholderData: (previous, query) =>
      query?.queryKey.at(-1) === displayCurrency ? previous : undefined,
  });
  const visibleCampaigns = campaignsQuery.data?.items ?? [];
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const toggleCampaign = (id: string) =>
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  const submit = async () => {
    if (iconPending || isSubmitting) return;
    const trimmedName = name.trim();
    if (!trimmedName) { setNameError(true); return setError(tx("Name is required.")); }
    setNameError(false);
    if (!telegramChannelId) return setError(tx("Telegram channel is required."));
    if (!selectedIds.length)
      return setError(tx("Hypothesis must contain at least 1 campaign."));
    try {
      await onSubmit({
        name: trimmedName,
        iconId,
        telegramChannelId,
        assignedMemberId,
        description: description.trim() || null,
        adCampaignIds: selectedIds,
      });
      drafts.clearCurrentDraft();
    } catch {
      setError(tx("Could not save the hypothesis. Your draft is still available."));
    }
  };

  const campaignSearchInput = <Input
    value={campaignSearch}
    onChange={(event) => { setCampaignSearch(event.target.value); campaignPagination.resetPage(); }}
    placeholder={tx("Search campaigns")}
    disabled={!telegramChannelId}
    className={v2 ? undefined : "mb-2"}
  />;

  return (
    <DraftModalScaffold
      open={open}
      onClose={onClose}
      title={hypothesis ? tx("Edit hypothesis") : tx("Create hypothesis")}
      titleIcon={featureModalIcon("hypothesis")}
      loading={isSubmitting}
      drafts={loading || hypothesis ? [] : drafts.pendingDrafts}
      draftTitleFor={(draft) => draft.name.trim() || tx("Unfinished hypothesis")}
      onContinueDraft={drafts.continueDraft}
      onDeleteDraft={drafts.deleteDraft}
      onCreateDraft={drafts.createNewDraft}
    >
      {loading ? (
        <AdFormSkeleton />
      ) : (
        <div className="space-y-4">
          <div className={v2 ? undefined : "grid gap-3 md:grid-cols-[auto_minmax(0,1fr)]"}>
            {!v2 &&
            <FormField label={tx("Emoji")}>
              <IconPicker
                compact
                iconId={iconId}
                icon={draftIconPresentation}
                onChange={(value, presentation) => {
                  setIconId(value);
                  setDraftIconPresentation(presentation ?? null);
                }}
                buttonLabel={tx("Add emoji")}
                iconOnly
              />
            </FormField>
            }
            <FormField label={tx("Member")}>
              <MemberSelect
                value={assignedMemberId}
                onChange={(value) => setAssignedMemberId(value || null)}
                defaultToCurrent={!hypothesis}
              />
            </FormField>
          </div>
          <FormField label={tx("Own Telegram Channel")} required>
            <CustomSelect
              value={telegramChannelId}
              onChange={(value) => {
                if (value !== telegramChannelId) setSelectedIds([]);
                setTelegramChannelId(value);
                setCampaignSearch("");
                campaignPagination.resetPage();
                setError("");
              }}
              placeholder={tx("Select channel")}
              options={channels.map((channel) => ({
                value: channel.id,
                label: channel.title,
                iconUrl: channel.photoUrl,
                iconFallback: channel.title,
              }))}
            />
          </FormField>
          {v2 ? <IconNameField
            label={tx("Name")}
            error={nameError ? error : undefined}
            picker={{ iconId, icon: draftIconPresentation, onChange: (value, presentation) => { setIconId(value); setDraftIconPresentation(presentation ?? null); }, onPendingChange: setIconPending, disabled: iconPending, buttonLabel: tx("Add emoji") }}
            input={{ value: name, required: true, onChange: (event) => { setName(event.target.value); if (nameError) { setNameError(false); setError(""); } } }}
          /> : <FormField label={tx("Name")} required>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </FormField>}
          <FormField label={tx("Description")}>
            <Textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          <div>
            <div className={`mb-2 flex items-center ${v2 ? "justify-end" : "justify-between"} gap-3`}>
              {!v2 && <p className="text-sm font-medium text-slate-200">{tx("Campaigns")}</p>}
              <span className="text-xs text-slate-400">
                {tx("Selected: {count}", { count: selectedIds.length })}
              </span>
            </div>
            {v2 ? <StepField label={tx("Campaigns")}>{campaignSearchInput}</StepField> : campaignSearchInput}
            <div className="max-h-72 space-y-2 overflow-auto rounded-lg border border-slate-800 p-2">
              {campaignsQuery.isLoading && telegramChannelId ? (
                <p className="p-2 text-sm text-slate-400">{tx("Loading campaigns…")}</p>
              ) : null}
              {!telegramChannelId ? (
                <p className="p-2 text-sm text-slate-400">
                  {tx("Select a channel to load campaigns.")}
                </p>
              ) : null}
              {visibleCampaigns.map((campaign) => (
                <div key={campaign.id}>
                  {renderCampaign(campaign, selectedSet.has(campaign.id), () =>
                    toggleCampaign(campaign.id),
                  )}
                </div>
              ))}
              {telegramChannelId &&
              !campaignsQuery.isLoading &&
              !visibleCampaigns.length ? (
                <p className="p-2 text-sm text-slate-400">
                  {tx("No campaigns available for this channel.")}
                </p>
              ) : null}
            </div>
            {campaignsQuery.data ? (
              <Pagination
                {...campaignsQuery.data.pagination}
                onPageChange={campaignPagination.setPage}
                onPageSizeChange={campaignPagination.setPageSize}
                loading={campaignsQuery.isLoading}
              />
            ) : null}
            {error && (!v2 || !nameError) ? (
              <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={onClose}>
              {tx("Cancel")}
            </Button>
            <Button type="button" loading={isSubmitting} disabled={iconPending} onClick={submit}>
              {tx("Save")}
            </Button>
          </div>
        </div>
      )}
    </DraftModalScaffold>
  );
}
