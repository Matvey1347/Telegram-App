"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Slider from "@radix-ui/react-slider";
import { CirclePlus } from "lucide-react";
import type { TelegramInviteLink, TelegramInviteLinkOption } from "@/lib/api";
import { apiErrorMessage, getAllTelegramChannelInviteLinks, telegramChannelsApi } from "@/lib/api";
import { withFreshApiReads } from "@/lib/http/api-client";
import { telegramChannelKeys } from "@/lib/query-keys";
import { SYSTEM_BRAND } from "@/lib/app-brand";
import { IntegerInput } from "@/components/ui/integer-input";
import { useModalAction } from "@/hooks/use-modal-action";
import {
  Button,
  CustomSelect,
  DateInput,
  FormError,
  FormField,
  Input,
  TimeInput,
  ToggleRow,
} from "@/components/ui/primitives";
import { useWindowText } from "./use-window-text";

const timeLimitPresets = [
  { label: "channelWindows.newLink.hour", milliseconds: 60 * 60 * 1000 },
  { label: "channelWindows.newLink.week", milliseconds: 7 * 24 * 60 * 60 * 1000 },
  { label: "channelWindows.newLink.month", milliseconds: 30 * 24 * 60 * 60 * 1000 },
  { label: null, milliseconds: null },
] as const;
const userLimitPresets = [1, 10, 50, 100, null] as const;
type UnknownCreation = { outcomeId?: string; url?: string };
const outcomeId = (value: UnknownCreation) => value.outcomeId ?? "legacy";
const unknownKey = (channelId: string) => ["invite-creation-unknown", channelId] as const;
const storageKey = (channelId: string) => `invite-creation-unknown:${channelId}`;
function ambiguous(error: unknown) {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  return !error.response || (status !== undefined && status >= 500) || error.response.data?.code === "INVITE_CREATION_UNKNOWN";
}

function localDateParts(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

function InviteLimitSlider({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: readonly { label: string }[];
  onChange: (value: number) => void;
}) {
  const max = options.length - 1;
  return (
    <div className="space-y-1">
      <Slider.Root
        value={[value]}
        min={0}
        max={max}
        step={1}
        onValueChange={([nextValue]) => onChange(nextValue ?? value)}
        aria-label={label}
        className="relative mx-4 flex h-8 touch-none select-none items-center"
      >
        <Slider.Track className="relative h-1 grow rounded-full bg-neutral-300">
          <Slider.Range className="absolute h-full rounded-full bg-blue-500" />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-between"
          >
            {options.map((option, index) => (
              <span
                key={option.label}
                className={`h-2 w-2 rounded-full border border-neutral-950 ${
                  index <= value ? "bg-blue-500" : "bg-neutral-300"
                }`}
              />
            ))}
          </span>
        </Slider.Track>
        <Slider.Thumb
          aria-label={label}
          className="block h-5 w-5 rounded-full border-2 border-blue-500 bg-neutral-900 shadow-sm shadow-black/50 outline-none ring-blue-500/30 transition focus-visible:ring-4"
        />
      </Slider.Root>
      <div className="relative mx-4 h-5 text-xs font-medium text-neutral-300">
        {options.map((option, index) => (
          <span
            key={option.label}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${(index / max) * 100}%` }}
          >
            {option.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Creates a Telegram invite link with a channel-authorized MTProto account. */
export function TelegramInviteLinkCreateInline({
  channelId,
  onCreated,
  open: controlledOpen,
  onOpenChange,
  initialTitle = "",
  onPendingChange,
  onCancel,
}: {
  channelId: string;
  onCreated: (link: TelegramInviteLink) => void;
  open?: boolean;
  initialTitle?: string;
  onOpenChange?: (open: boolean) => void;
  /** Lets a hosting modal show its own loader while the link is created. */
  onPendingChange?: (pending: boolean) => void;
  /** Cancel only; `onOpenChange` also closes the form after a link is created. */
  onCancel?: () => void;
}) {
  const { say } = useWindowText();
  const queryClient = useQueryClient();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const [accountId, setAccountId] = useState("");
  const setOpen = (next: boolean) => {
    if (!next) setAccountId("");
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const [title, setTitle] = useState(initialTitle);
  const [requestNeeded, setRequestNeeded] = useState(true);
  const [monthlyFeeEnabled, setMonthlyFeeEnabled] = useState(false);
  const unknownQuery = useQuery<UnknownCreation | null>({
    queryKey: unknownKey(channelId), enabled: false, gcTime: Infinity,
    queryFn: async () => null,
    initialData: () => {
      try { return JSON.parse(sessionStorage.getItem(storageKey(channelId)) || "null"); } catch { return null; }
    },
  });
  const unknownCreation = unknownQuery.data;
  const [review, setReview] = useState<{ channelId: string; outcomeId: string; links: TelegramInviteLinkOption[] } | null>(null);
  const reviewed = Boolean(unknownCreation && review?.channelId === channelId && review.outcomeId === outcomeId(unknownCreation));
  const reviewLinks = reviewed ? review?.links ?? null : null;
  const setUnknownCreation = (id: string, value: UnknownCreation | null) => {
    queryClient.setQueryData(unknownKey(id), value);
    try { if (value) sessionStorage.setItem(storageKey(id), JSON.stringify(value)); else sessionStorage.removeItem(storageKey(id)); } catch { /* cache still protects this session */ }
  };
  const [monthlyFeeStars, setMonthlyFeeStars] = useState("");
  const [timeLimitPreset, setTimeLimitPreset] = useState(3);
  const [expiryDate, setExpiryDate] = useState("");
  const [expiryTime, setExpiryTime] = useState("");
  const [userLimitPreset, setUserLimitPreset] = useState(4);
  const [usageLimit, setUsageLimit] = useState("");
  const sources = useQuery({
    queryKey: telegramChannelKeys.inviteLinkAccounts(channelId),
    queryFn: ({ signal }) => telegramChannelsApi.inviteLinkAccounts(channelId, signal),
    enabled: open && Boolean(channelId),
    placeholderData: () => undefined,
    staleTime: 30_000,
  });
  const accounts = sources.data ?? [];
  const selectableAccounts = accounts.filter((account) => account.canCreate !== false);
  const selectedAccount = selectableAccounts.find((account) => account.sourceId === accountId)
    ?? selectableAccounts.find((account) => account.isPreferredInviteLinkAccount)
    ?? selectableAccounts[0];
  const isSystemBot = selectedAccount?.sourceId === "system-bot-production";
  const unavailableText = (account: typeof accounts[number]) =>
    account.unavailableCode === "botMissing" ? say("channelWindows.newLink.botMissing") :
    account.unavailableCode === "permission" ? say("channelWindows.newLink.botPermission") :
      account.unavailableCode === "checkFailed" ? say("channelWindows.newLink.botCheckFailed") : account.unavailableReason;
  const createAction = useModalAction();
  const create = useMutation({
    retry: false,
    mutationFn: (submission: {
      channelId: string;
      request: Parameters<typeof telegramChannelsApi.createInviteLink>[1];
      creatorUsername: string;
      creatorPhotoUrl?: string | null;
    }) =>
      telegramChannelsApi.createInviteLink(submission.channelId, submission.request),
    onError: (error, submission) => {
      if (!ambiguous(error)) return;
      const url = axios.isAxiosError(error) ? error.response?.data?.details?.url : undefined;
      setReview(null);
      setUnknownCreation(submission.channelId, { outcomeId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, ...(typeof url === "string" && /^https:\/\/t\.me\/\+[a-zA-Z0-9_-]+$/.test(url) ? { url } : {}) });
    },
    onSuccess: (link, submission) => {
      // During rolling upgrades the create endpoint can omit presentation.
      // Use the submitted actor even if the account query changed in flight.
      const immediatelySelectableLink: TelegramInviteLink = {
        ...link,
        name: link.name || submission.request.title,
        creatorUsername: link.creatorUsername ?? submission.creatorUsername,
        creatorPhotoUrl: link.creatorPhotoUrl ?? submission.creatorPhotoUrl ?? null,
        creatorIsSystemBot: link.creatorIsSystemBot ?? submission.request.mtprotoAccountId === "system-bot-production",
      };
      queryClient.setQueryData<TelegramInviteLinkOption[]>(
        telegramChannelKeys.inviteLinkInitial(
          submission.channelId,
          immediatelySelectableLink.id,
        ),
        [immediatelySelectableLink],
      );
      onCreated(immediatelySelectableLink);
      setTitle("");
      setOpen(false);
      void queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.inviteLinks(submission.channelId),
        refetchType: "none",
      });
    },
  });
  const pending = createAction.pending || create.isPending;
  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);
  function submit() {
    if (!selectedAccount || unknownCreation || (isSystemBot && requestNeeded && userLimitPreset < 4)) return;
    const submission = {
      channelId,
      creatorUsername: selectedAccount.displayName.replace(/^@/, ""),
      creatorPhotoUrl: selectedAccount.avatarUrl,
      request: {
        title: isSystemBot ? title.trim() : title.trim().slice(0, 32),
        requestNeeded,
        mtprotoAccountId: selectedAccount.sourceId,
        ...(timeLimitPreset < 3 && expiryDate && expiryTime
          ? { expiresAt: new Date(`${expiryDate}T${expiryTime}`).toISOString() }
          : {}),
        ...(userLimitPreset < 4 && Number(usageLimit) > 0
          ? { usageLimit: Number(usageLimit) }
          : {}),
        ...(monthlyFeeEnabled && !isSystemBot && Number(monthlyFeeStars) > 0
          ? { monthlyFeeStars: Number(monthlyFeeStars) }
          : {}),
      },
    };
    void createAction.run(() => create.mutateAsync(submission), {
      rethrow: true,
      errorMessage: (error) => ambiguous(error)
        ? ""
        : error instanceof Error && !axios.isAxiosError(error) ? error.message : apiErrorMessage(error),
    }).catch(() => undefined);
  }

  if (!open && controlledOpen === undefined) {
    return (
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={!channelId}
        onClick={() => setOpen(true)}
      >
        <CirclePlus size={15} /> {say("channelWindows.newLink.open")}
      </Button>
    );
  }

  if (!open) return null;

  const hasInvalidEnabledNumber =
    (monthlyFeeEnabled && Number(monthlyFeeStars) < 1) ||
    (userLimitPreset < 4 && Number(usageLimit) < 1);
  const selectTimeLimitPreset = (nextPreset: number) => {
    setTimeLimitPreset(nextPreset);
    const duration = timeLimitPresets[nextPreset]?.milliseconds;
    if (!duration) return;
    const parts = localDateParts(new Date(Date.now() + duration));
    setExpiryDate(parts.date);
    setExpiryTime(parts.time);
  };
  const selectUserLimitPreset = (nextPreset: number) => {
    setUserLimitPreset(nextPreset);
    const value = userLimitPresets[nextPreset];
    if (value) setUsageLimit(String(value));
  };
  return (
    <div className="space-y-3 rounded-lg border border-blue-900/60 bg-blue-950/20 p-3">
      <p className="text-sm font-medium text-blue-100">
        {say("channelWindows.newLink.title")}
      </p>
      <FormField label={say("channelWindows.newLink.name")} required>
        <Input
          value={title}
          maxLength={isSystemBot ? 256 : 32}
          placeholder={say("channelWindows.newLink.namePlaceholder")}
          onChange={(event) => setTitle(event.target.value)}
          disabled={pending}
        />
      </FormField>
      <FormField label={say("channelWindows.newLink.account")} required>
        <CustomSelect
          value={selectedAccount?.sourceId ?? ""}
          onChange={(value) => { setAccountId(value); if (value === "system-bot-production") setMonthlyFeeEnabled(false); else setTitle((current) => current.slice(0, 32)); }}
          disabled={sources.isLoading || pending || !accounts.length}
          placeholder={
            sources.isLoading ? say("channelWindows.newLink.accountsLoading") : say("channelWindows.newLink.accountSelect")
          }
          options={accounts.map((account) => ({
            value: account.sourceId,
            label: account.displayName,
            disabled: account.canCreate === false,
            disabledReason: unavailableText(account),
            meta: account.canCreate === false ? say("channelWindows.newLink.botUnavailable") : account.role === "OWNER" ? say("channelWindows.newLink.owner") : say("channelWindows.newLink.manager"),
            iconUrl: account.avatarUrl ?? (account.sourceId === "system-bot-production" ? SYSTEM_BRAND.v2Mark : undefined),
            iconFallback: account.displayName,
          }))}
        />
        {accounts.filter((account) => account.canCreate === false && account.unavailableReason).map((account) => (
          <p key={account.sourceId} className="mt-1 text-xs text-amber-300">{account.displayName}: {unavailableText(account)}</p>
        ))}
      </FormField>
      <ToggleRow
        checked={requestNeeded}
        onChange={setRequestNeeded}
        activeTone="blue"
        label={say("channelWindows.newLink.approval")}
        description={say("channelWindows.newLink.approvalHint")}
      />
      <ToggleRow
        checked={isSystemBot ? false : monthlyFeeEnabled}
        onChange={setMonthlyFeeEnabled}
        disabled={isSystemBot || pending}
        activeTone="blue"
        label={say("channelWindows.newLink.fee")}
        description={say(isSystemBot ? "channelWindows.newLink.botNoFee" : "channelWindows.newLink.feeHint")}
      />
      {monthlyFeeEnabled && !isSystemBot ? (
        <FormField label={say("channelWindows.newLink.feeAmount")} required>
          <IntegerInput
            min={1}
            value={monthlyFeeStars}
            onChange={(event) => setMonthlyFeeStars(event.target.value)}
            disabled={pending}
            placeholder={say("channelWindows.newLink.maximum")}
          />
        </FormField>
      ) : null}
      <section className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <div>
          <p className="text-sm font-medium text-white">{say("channelWindows.newLink.time")}</p>
          <p className="mt-1 text-sm text-neutral-400">
            {say("channelWindows.newLink.timeHint")}
          </p>
        </div>
        <InviteLimitSlider
          label={say("channelWindows.newLink.timeSlider")}
          value={timeLimitPreset}
          options={timeLimitPresets.map(({ label }) => ({ label: label ? say(label) : "∞" }))}
          onChange={selectTimeLimitPreset}
        />
        {timeLimitPreset < 3 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={say("channelWindows.newLink.expiryDate")} required>
              <DateInput
                value={expiryDate}
                min={localDateParts(new Date()).date}
                onChange={(event) => setExpiryDate(event.target.value)}
                disabled={pending}
              />
            </FormField>
            <FormField label={say("channelWindows.newLink.expiryTime")} required>
              <TimeInput
                value={expiryTime}
                onChange={(event) => setExpiryTime(event.target.value)}
                disabled={pending}
              />
            </FormField>
          </div>
        ) : null}
      </section>
      {isSystemBot && requestNeeded && userLimitPreset < 4 ? (
        <FormError message={say("channelWindows.newLink.botLimitApproval")} />
      ) : null}
      <section className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <div>
          <p className="text-sm font-medium text-white">
            {say("channelWindows.newLink.users")}
          </p>
          <p className="mt-1 text-sm text-neutral-400">
            {say("channelWindows.newLink.usersHint")}
          </p>
        </div>
        <InviteLimitSlider
          label={say("channelWindows.newLink.usersSlider")}
          value={userLimitPreset}
          options={userLimitPresets.map((preset) => ({
            label: preset === null ? "∞" : String(preset),
          }))}
          onChange={selectUserLimitPreset}
        />
        {userLimitPreset < 4 ? (
          <FormField label={say("channelWindows.newLink.usersCount")} required>
            <IntegerInput
              min={1}
              value={usageLimit}
              onChange={(event) => setUsageLimit(event.target.value)}
              disabled={pending}
              placeholder={say("channelWindows.newLink.maximum")}
            />
          </FormField>
        ) : null}
      </section>
      {sources.isError ? (
        <FormError message={say("channelWindows.newLink.accountsFailed")} />
      ) : null}
      {!sources.isLoading && !sources.isError && !accounts.length ? (
        <FormError message={say("channelWindows.newLink.noAccount")} />
      ) : null}
      {unknownCreation ? (
        <div role="alert" className="space-y-1 text-sm text-amber-300">
          <p>{say("channelWindows.newLink.unknown")}</p>
          {unknownCreation.url ? <p className="break-all">{unknownCreation.url}</p> : null}
          <Button type="button" variant="secondary" onClick={() => {
            setReview(null);
            const requestedChannel = channelId;
            const requestedOutcome = outcomeId(unknownCreation);
            void withFreshApiReads(() => getAllTelegramChannelInviteLinks(channelId)).then((links) => {
              const current = queryClient.getQueryData<UnknownCreation | null>(unknownKey(requestedChannel));
              if (current && outcomeId(current) === requestedOutcome) setReview({ channelId: requestedChannel, outcomeId: requestedOutcome, links });
            }).catch(() => setReview(null));
          }}>{say("channelWindows.newLink.reviewLinks")}</Button>
          {reviewLinks && <ul>{reviewLinks.map((link) => <li key={link.id} className="break-all">{link.name || link.url}: {link.url}</li>)}</ul>}
          {reviewed && <Button type="button" variant="secondary" onClick={() => {
            const current = queryClient.getQueryData<UnknownCreation | null>(unknownKey(channelId));
            if (current && review && outcomeId(current) === review.outcomeId) setUnknownCreation(channelId, null);
            setReview(null);
          }}>{say("channelWindows.newLink.retryConfirmed")}</Button>}
        </div>
      ) : null}
      {create.isError && !unknownCreation ? (
        <FormError message={say("channelWindows.newLink.failed")} />
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => { setOpen(false); onCancel?.(); }}
          disabled={pending}
        >
          {say("channelWindows.newLink.cancel")}
        </Button>
        <Button
          type="button"
          loading={pending}
          disabled={
            !title.trim() ||
            !selectedAccount ||
            Boolean(unknownCreation) ||
            Boolean(isSystemBot && requestNeeded && userLimitPreset < 4) ||
            hasInvalidEnabledNumber ||
            (timeLimitPreset < 3 && (!expiryDate || !expiryTime))
          }
          onClick={submit}
        >
          {say("channelWindows.newLink.create")}
        </Button>
      </div>
    </div>
  );
}
