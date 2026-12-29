"use client";

import type { CampaignInviteRule, CampaignInviteWindow } from "@telegram-system/shared";
import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { TelegramInviteLink, TelegramInviteLinkOption } from "@/lib/api";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { inviteLinkCreatorFallback } from "@/lib/features/telegram/telegram-invite-link-creator";
import {
  isTelegramInviteLink,
  normalizeTelegramInviteLink,
  telegramInviteLinkOptionLabel,
} from "@/lib/features/telegram/telegram-invite-link-options";
import { TelegramInviteLinkOptionLabel } from "@/components/features/telegram/telegram/telegram-invite-link-option-label";
import { TelegramInviteLinkCreatorAvatar } from "@/components/features/telegram/telegram/telegram-invite-link-creator-avatar";
import { CampaignMultiValueSelect } from "./campaign-multi-value-select";
import { CustomSelect, DateInput } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";

export function CampaignInviteLinksSelect({
  channelId,
  campaignId,
  value,
  initialLinks,
  enabled,
  onChange,
  windows,
  onWindowChange,
  observations = [],
  loadingLabel = "Loading invite links…",
  placeholder = "Select invite links",
}: {
  channelId: string;
  campaignId?: string;
  value: string[];
  initialLinks: TelegramInviteLink[];
  enabled: boolean;
  onChange: (value: string[]) => void;
  windows: Record<string, CampaignInviteRule>;
  observations?: CampaignInviteWindow[];
  onWindowChange: (id: string, rule: CampaignInviteRule) => void;
  loadingLabel?: string;
  placeholder?: string;
}) {
  const i18n = useOptionalI18n();
  const tr = (key: TranslationKey, fallback: string) => {
    const translated = i18n?.t(key);
    return translated && translated !== key ? translated : fallback;
  };
  const [registeredLinks, setRegisteredLinks] = useState<TelegramInviteLinkOption[]>([]);
  const [openWindows, setOpenWindows] = useState<string[]>([]);
  const selectedIdsRef = useRef(value);
  useEffect(() => {
    selectedIdsRef.current = value;
  }, [value]);

  const query = useTelegramInviteLinkOptions({
    channelId,
    selectedId: value[0],
    selectedIds: value,
    enabled,
    includeUnavailable: false,
    availableForCampaignId: campaignId,
    seedLinks: initialLinks,
  });
  const registerLink = useRegisterTelegramInviteLink({
    channelId,
    onRegistered: (link) => {
      const option: TelegramInviteLinkOption = {
        id: link.id,
        telegramChannelId: channelId,
        name: link.name,
        url: link.url,
      };
      setRegisteredLinks((current) => [
        ...current.filter((item) => item.id !== link.id),
        option,
      ]);
      onChange([...new Set([...selectedIdsRef.current, link.id])]);
    },
  });

  const optionsById = new Map(
    [...query.links, ...registeredLinks.filter((link) => link.telegramChannelId === channelId)]
      .map((link) => [link.id, link]),
  );
  const activeWindows = value.filter((id) => openWindows.includes(id) || windows[id]?.fromDate || windows[id]?.currentRequests);
  const availableIds = value.filter((id) => !activeWindows.includes(id));
  const windowOption = (id: string) => {
    const link = optionsById.get(id);
    const label = link ? telegramInviteLinkOptionLabel(link) : tr("ads.invite_fallback", "Пригласительная ссылка");
    return {
      value: id,
      label,
      labelContent: link ? <TelegramInviteLinkOptionLabel link={link} /> : label,
      icon: <TelegramInviteLinkCreatorAvatar isSystemBot={link?.creatorIsSystemBot} photoUrl={link?.creatorPhotoUrl} label={link ? inviteLinkCreatorFallback(link) : label} />,
    };
  };

  return (
    <div className="space-y-2"><CampaignMultiValueSelect
      value={value}
      onChange={onChange}
      onOpen={query.requestAll}
      loading={query.loading}
      loadingLabel={loadingLabel}
      placeholder={placeholder}
      options={[...optionsById.values()].map((link) => ({
        value: link.id,
        label: telegramInviteLinkOptionLabel(link),
        labelContent: <TelegramInviteLinkOptionLabel link={link} />,
        description: link.url,
        searchText: `${link.url} ${normalizeTelegramInviteLink(link.url) ?? ""}`,
        iconFallback: inviteLinkCreatorFallback(link),
        icon: (
          <TelegramInviteLinkCreatorAvatar
            isSystemBot={link.creatorIsSystemBot}
            photoUrl={link.creatorPhotoUrl}
            label={inviteLinkCreatorFallback(link)}
          />
        ),
      }))}
      normalizeSearch={(input) => normalizeTelegramInviteLink(input) ?? input}
      canCreateOption={(input) =>
        isTelegramInviteLink(input) &&
        ![...optionsById.values()].some(
          (link) => normalizeTelegramInviteLink(link.url) === normalizeTelegramInviteLink(input),
        )
      }
      onCreateOption={async (url) => {
        await registerLink.mutateAsync(url);
      }}
    />
    {activeWindows.map((id) => {
      const rule = windows[id] ?? {};
      const observation = observations.find((item) => item.inviteLinkId === id);
      return <div key={id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <CustomSelect ariaLabel={`${tr("ads.invite_restriction_link", "Ссылка для ограничения")}: ${windowOption(id).label}`} frameLabel={tr("ads.invite_restriction_link", "Ссылка для ограничения")} value={id} searchable={false} options={[id, ...availableIds].map(windowOption)} onChange={(next) => {
          if (!next || next === id) return;
          onWindowChange(id, {});
          onWindowChange(next, rule);
          setOpenWindows((current) => [...new Set([...current.filter((item) => item !== id), next])]);
        }} />
        <DateInput className="col-span-2 sm:col-span-1" aria-label={`${tr("ads.invite_count_from", "Считать с даты")}: ${windowOption(id).label}`} frameLabel={tr("ads.invite_count_from", "Считать с даты")} value={rule.fromDate || ""} onChange={(event) => onWindowChange(id, { ...rule, fromDate: event.target.value })} />
        <CustomSelect
          ariaLabel={`${tr("ads.invite_request_count", "Подсчёт заявок")}: ${windowOption(id).label}`}
          frameLabel={tr("ads.invite_request_count", "Подсчёт заявок")}
          value={rule.currentRequests ? "current" : "period"}
          searchable={false}
          options={[{ value: "period", label: tr("ads.invite_requests_from", "Заявки с даты") }, { value: "current", label: tr("ads.invite_current_requests", "Текущие заявки") }]}
          onChange={(mode) => onWindowChange(id, { ...rule, currentRequests: mode === "current" })}
        />
        <button type="button" aria-label={`${tr("ads.invite_remove_restriction", "Убрать ограничение")}: ${windowOption(id).label}`} title={tr("ads.invite_remove_restriction", "Убрать ограничение")} className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-600 text-red-400 hover:bg-red-950/50 hover:text-red-300" onClick={() => { onWindowChange(id, {}); setOpenWindows((current) => current.filter((item) => item !== id)); }}><Trash2 size={16} /></button>
        {observation?.pendingCount != null && (
          <p className="col-span-full text-xs text-neutral-400">
            {tr("ads.invite_queued", "В очереди")} {observation.pendingCount.toLocaleString()}
            {observation.peakPendingCount != null ? ` · ${tr("ads.invite_peak", "Пик")} ${observation.peakPendingCount.toLocaleString()}` : ""}
          </p>
        )}
      </div>;
    })}
    {availableIds.length > 0 && <CustomSelect ariaLabel={tr("ads.invite_restrict_by_date", "Ограничить ссылку по дате")} value="" placeholder={tr("ads.invite_configure_count", "Настроить подсчёт для ссылки…")} searchable={false} options={availableIds.map(windowOption)} onChange={(id) => { if (id) setOpenWindows((current) => [...new Set([...current, id])]); }} />}
    </div>
  );
}
