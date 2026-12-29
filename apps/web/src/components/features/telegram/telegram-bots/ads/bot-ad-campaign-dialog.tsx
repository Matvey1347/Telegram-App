"use client";

import {
  PromoPicker,
  type PromoChoice,
} from "@/components/features/growth/ad-campaigns/promo-picker";
import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BOT_AD_PLACEMENT_LIMIT,
  type BotAdChannelOption,
  type CreateBotAdPlacements,
  type ResolvedEmoji,
} from "@telegram-system/shared";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { CommonAdSlotOptions } from "@/components/features/growth/common-ad-slot-options";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Button,
  DateInput,
  FormError,
  FormField,
  Input,
  Modal,
  MultiSelect,
  TimeInput,
  localDateTimeInputToIso,
} from "@/components/ui/primitives";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { telegramChannelNetworksApi } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import type { BotAdPlacementSeed } from "./bot-ad-placement-dialogs";
import {
  botAdCampaignAutoName,
  nextBotAdCampaignTitle,
} from "./bot-ad-campaign-auto-name";
import { channelName } from "@/lib/channel-name";
import { useBotAdsText } from "./use-bot-ads-text";

type CampaignDraft = {
  title: string;
  promoId: string;
  channelIds: string[];
  networkIds: string[];
  mode: "channels" | "networks";
  date: string;
  time: string;
  iconId: string | null;
  icon: ResolvedEmoji | null;
};

function initialDraft(seed: BotAdPlacementSeed): CampaignDraft {
  return {
    title: seed.title ?? seed.promo?.title ?? "",
    promoId: seed.promo?.id ?? "",
    channelIds: seed.channelId ? [seed.channelId] : [],
    networkIds: [],
    mode: "channels",
    date: "",
    time: "",
    iconId: null,
    icon: null,
  };
}

function normalizeCampaignDraft(
  value: unknown,
  fallback: CampaignDraft,
): CampaignDraft {
  if (!value || typeof value !== "object") return fallback;
  const draft = value as Partial<CampaignDraft>;
  const ids = (items: unknown) =>
    Array.isArray(items)
      ? items.filter((id): id is string => typeof id === "string")
      : [];
  return {
    title: typeof draft.title === "string" ? draft.title : fallback.title,
    promoId:
      typeof draft.promoId === "string" ? draft.promoId : fallback.promoId,
    channelIds: ids(draft.channelIds),
    networkIds: ids(draft.networkIds),
    mode: draft.mode === "networks" ? "networks" : "channels",
    date: typeof draft.date === "string" ? draft.date : "",
    time: typeof draft.time === "string" ? draft.time : "",
    iconId: typeof draft.iconId === "string" ? draft.iconId : null,
    icon: draft.icon && typeof draft.icon === "object" ? draft.icon : null,
  };
}

export function BotAdCampaignDialog({
  seed,
  promos,
  channels,
  pending,
  loading,
  failed,
  error,
  onClose,
  onSave,
  workspaceId,
  botScope,
}: {
  seed: BotAdPlacementSeed;
  promos: PromoChoice[];
  channels: BotAdChannelOption[];
  pending: boolean;
  loading: boolean;
  failed: boolean;
  error?: string;
  onClose: () => void;
  onSave: (input: CreateBotAdPlacements) => Promise<void>;
  workspaceId: string;
  botScope: string;
}) {
  const { say, v2, locale } = useBotAdsText();
  const [form, setForm] = useState(() => initialDraft(seed));
  const {
    title,
    promoId,
    channelIds,
    networkIds,
    mode,
    date,
    time,
    iconId,
    icon,
  } = form;
  const autoTitle = useRef<string | null>(seed.promo?.title ?? null);
  const patch = (value: Partial<CampaignDraft>) =>
    setForm((current) => {
      const next = { ...current, ...value };
      if (value.date === undefined && value.promoId === undefined) return next;
      const promoTitle =
        promos.find(({ id }) => id === next.promoId)?.title ?? "";
      const generated = botAdCampaignAutoName(next.date, promoTitle);
      const title = nextBotAdCampaignTitle(
        next.title,
        autoTitle.current,
        generated,
      );
      if (title === null) return next;
      autoTitle.current = title;
      return { ...next, title };
    });
  const initial = useCallback(() => initialDraft(seed), [seed]);
  const normalize = useCallback(
    (value: unknown) => normalizeCampaignDraft(value, initial()),
    [initial],
  );
  const drafts = useWorkspaceModalDrafts<CampaignDraft>({
    namespace: `bot-ads:placement:${botScope}`,
    workspaceId,
    schemaVersion: 1,
    open: true,
    enabled: Boolean(workspaceId),
    value: form,
    createInitialValue: initial,
    normalize,
    onRestore: setForm,
    isMeaningful: (value) =>
      JSON.stringify(value) !== JSON.stringify(initial()),
    previewFor: (value) => ({
      title: value.title.trim() || say("botAds.unfinished"),
      subtitle: [value.date, value.time].filter(Boolean).join(" "),
      icon: value.icon,
    }),
  });
  const request = useRef<{ signature: string; input: CreateBotAdPlacements }>(
    null,
  );
  const networks = useQuery({
    queryKey: networkKeys.options(),
    queryFn: telegramChannelNetworksApi.listOptions,
    enabled: mode === "networks",
  });
  const eligibleIds = new Set(channels.map(({ id }) => id));
  const eligibleNetworks =
    networks.data?.filter((network) =>
      network.channels.some(({ id }) => eligibleIds.has(id)),
    ) ?? [];
  const targets =
    mode === "channels"
      ? channelIds
      : [
          ...new Set(
            eligibleNetworks
              .filter(({ id }) => networkIds.includes(id))
              .flatMap((network) => network.channels.map(({ id }) => id))
              .filter((id) => eligibleIds.has(id)),
          ),
        ];
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const plannedAt = localDateTimeInputToIso(date, time);
  const [openedAt] = useState(() => Date.now());
  const [invalidTime, setInvalidTime] = useState(false);
  const [iconPending, setIconPending] = useState(false);
  const future = Boolean(plannedAt && Date.parse(plannedAt) > openedAt);
  const tooMany = targets.length > BOT_AD_PLACEMENT_LIMIT;
  const disabled =
    pending ||
    iconPending ||
    loading ||
    failed ||
    !title.trim() ||
    !promos.some(({ id }) => id === promoId) ||
    !targets.length ||
    tooMany ||
    !future ||
    targets.some((id) => !eligibleIds.has(id)) ||
    (mode === "networks" &&
      networkIds.some(
        (id) => !eligibleNetworks.some((network) => network.id === id),
      ));

  async function submit() {
    if (disabled || !plannedAt) return;
    if (Date.parse(plannedAt) <= Date.now()) {
      setInvalidTime(true);
      return;
    }
    setInvalidTime(false);
    const fields = {
      title: title.trim(),
      promoId,
      plannedAt,
      date,
      iconId: iconId ?? undefined,
      networkIds: mode === "networks" ? networkIds : undefined,
    };
    const signature = JSON.stringify([fields, targets]);
    if (request.current?.signature !== signature) {
      request.current = {
        signature,
        input: {
          ...fields,
          campaignId: crypto.randomUUID(),
          targets: targets.map((channelId) => ({
            channelId,
            id: crypto.randomUUID(),
          })),
        },
      };
    }
    try {
      await onSave(request.current.input);
      drafts.clearCurrentDraft();
      onClose();
    } catch {
      // The mutation reports the error and keeps the draft available to retry.
    }
  }

  function close() {
    if (pending) return;
    drafts.showDraftPicker();
    onClose();
  }

  return (
    <Modal
      open
      title={say("botAds.newCampaign")}
      size="sm"
      loading={pending}
      onClose={close}
      footer={
        drafts.pendingDrafts.length ? undefined : (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={close}
              disabled={pending}
            >
              {say("botAds.cancel")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={drafts.showDraftPicker}
              disabled={
                pending ||
                !drafts.currentDraft ||
                JSON.stringify(form) === JSON.stringify(initial())
              }
            >
              {say("botAds.saveDraft")}
            </Button>
            <Button
              type="submit"
              form="bot-ad-campaign-form"
              loading={pending}
              disabled={disabled}
            >
              {say("botAds.createCampaign")}
            </Button>
          </div>
        )
      }
    >
      {drafts.pendingDrafts.length ? (
        <ModalDraftPicker
          ru={locale === "ru"}
          drafts={drafts.pendingDrafts}
          onContinue={drafts.continueDraft}
          onDelete={drafts.deleteDraft}
          onCreateNew={drafts.createNewDraft}
        />
      ) : (
        <form
          id="bot-ad-campaign-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <IconNameField
            label={say("botAds.campaignName")}
            picker={{
              compact: true, iconOnly: true, iconId, icon, disabled: pending,
              onChange: (id, presentation) => patch({ iconId: id, icon: presentation ?? null }),
              onPendingChange: setIconPending,
              buttonLabel: say("botAds.campaignEmoji"),
            }}
            input={{
              "aria-label": say("botAds.campaignName"), value: title, required: true, maxLength: 160,
              disabled: pending, onChange: (event) => patch({ title: event.target.value }),
            }}
            classic={(picker, input) => (
              <div className="flex items-end gap-2">
                {picker}
                <div className="min-w-0 flex-1">
                  <FormField label={say("botAds.campaignName")} required>{input}</FormField>
                </div>
              </div>
            )}
          />
          <FormField label={say("botAds.promo")} required>
            <PromoPicker
              ariaLabel={say("botAds.promo")}
              value={promoId}
              onChange={(id) => patch({ promoId: id })}
              disabled={pending || loading}
              placeholder={say("botAds.selectPromo")}
              promos={promos.map((promo) => ({
                ...promo,
                status: promo.archivedAt ? "archived" : "active",
              }))}
            />
          </FormField>
          <div className="space-y-2">
            <SegmentedControl
              ariaLabel={say("botAds.targets")}
              value={mode}
              onChange={(mode) => patch({ mode })}
              disabled={pending}
              options={[
                { value: "channels", label: say("botAds.channels") },
                { value: "networks", label: say("botAds.networks") },
              ]}
            />
            {mode === "channels" ? (
              <FormField label={say("botAds.publishingChannels")} required>
                <MultiSelect
                  ariaLabel={say("botAds.publishingChannels")}
                  compactSelectedAfter={1}
                  value={channelIds}
                  onChange={(channelIds) => patch({ channelIds })}
                  disabled={pending || loading}
                  placeholder={say("botAds.selectChannels")}
                  options={channels.map(
                    ({ id, title, avatarPresentation }) => ({
                      value: id,
                      label: v2 ? channelName(title) : title,
                      iconFallback: title,
                      iconPresentation: avatarPresentation ?? undefined,
                    }),
                  )}
                />
              </FormField>
            ) : (
              <FormField label={say("botAds.publishingNetworks")} required>
                <MultiSelect
                  ariaLabel={say("botAds.publishingNetworks")}
                  value={networkIds}
                  onChange={(networkIds) => patch({ networkIds })}
                  disabled={pending || networks.isPending}
                  placeholder={say("botAds.selectNetworks")}
                  options={eligibleNetworks.map(
                    ({ id, name, iconPresentation }) => ({
                      value: id,
                      label: name,
                      iconPresentation: iconPresentation ?? undefined,
                    }),
                  )}
                />
                {networks.isError && (
                  <FormError message={say("botAds.networksFailed")} />
                )}
              </FormField>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={say("botAds.date")} required>
              <DateInput
                aria-label={say("botAds.date")}
                value={date}
                disabled={pending}
                onChange={(event) => {
                  setInvalidTime(false);
                  patch({ date: event.target.value });
                }}
              />
            </FormField>
            <FormField label={say("botAds.time", { timezone })} required>
              <TimeInput
                aria-label={say("botAds.timeShort")}
                value={time}
                disabled={pending}
                onChange={(event) => {
                  setInvalidTime(false);
                  patch({ time: event.target.value });
                }}
              />
            </FormField>
          </div>
          <fieldset disabled={pending}>
            <CommonAdSlotOptions
              displayTimezone={timezone}
              channelIds={tooMany ? [] : targets}
              date={date}
              selectedTime={time}
              onSelect={(time) => {
                setInvalidTime(false);
                patch({ time });
              }}
            />
          </fieldset>
          <p className="text-sm text-neutral-400">
            {say("botAds.campaignHint")}
          </p>
          {failed && <FormError message={say("botAds.optionsFailed")} />}
          {tooMany && (
            <FormError
              message={say("botAds.tooMany", { count: BOT_AD_PLACEMENT_LIMIT })}
            />
          )}
          {plannedAt && (!future || invalidTime) && (
            <FormError message={say("botAds.futureTime")} />
          )}
          {error && <FormError message={error} />}
        </form>
      )}
    </Modal>
  );
}
