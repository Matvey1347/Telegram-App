"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Slider from "@radix-ui/react-slider";
import { CirclePlus } from "lucide-react";
import type { TelegramInviteLinkOption } from "@/lib/api";
import type { TelegramInviteLinkOperationItem } from "@telegram-system/shared";
import { useInviteLinkOperation } from "./use-invite-link-operation";
import { InviteLinkOperationHistory } from "./invite-link-operation-history";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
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

const timeLimitPresets = [
  { label: "1 hour", milliseconds: 60 * 60 * 1000 },
  { label: "1 week", milliseconds: 7 * 24 * 60 * 60 * 1000 },
  { label: "1 month", milliseconds: 30 * 24 * 60 * 60 * 1000 },
  { label: "∞", milliseconds: null },
] as const;
const userLimitPresets = [1, 10, 50, 100, null] as const;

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
}: {
  channelId: string;
  onCreated: (link: TelegramInviteLinkOption) => void;
  open?: boolean;
  initialTitle?: string;
  onOpenChange?: (open: boolean) => void;
}) {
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
  const selectedAccount = accounts.find((account) => account.sourceId === accountId)
    ?? accounts.find((account) => account.isPreferredInviteLinkAccount)
    ?? accounts[0];
  const operations = useInviteLinkOperation(channelId, open);
  const [submittedAccount, setSubmittedAccount] = useState<{ operationId: string; username: string; photoUrl?: string | null; scope: string } | null>(null);
  const unknownTitle = operations.operations.some(({ items }) => items.some((item) => item.channelId === channelId && item.title === title.trim() && item.status === "UNKNOWN"));
  const createPending = operations.busy;
  async function submit() {
    if (!selectedAccount || !operations.ready || (operations.loading || operations.refreshingHistory) || operations.readError || operations.anyActive || unknownTitle) return;
    try {
      const accepted = await operations.admit([{
        channelId,
        title: title.trim(),
        requestNeeded,
        mtprotoAccountId: selectedAccount.sourceId,
        ...(timeLimitPreset < 3 && expiryDate && expiryTime
          ? { expiresAt: new Date(`${expiryDate}T${expiryTime}`).toISOString() }
          : {}),
        ...(userLimitPreset < 4 && Number(usageLimit) > 0
          ? { usageLimit: Number(usageLimit) }
          : {}),
        ...(monthlyFeeEnabled && Number(monthlyFeeStars) > 0
          ? { monthlyFeeStars: Number(monthlyFeeStars) }
          : {}),
      }]);
      setSubmittedAccount({ operationId: accepted.id, scope: operations.scopeKey, username: selectedAccount.displayName.replace(/^@/, ""), photoUrl: selectedAccount.avatarUrl });
    } catch { /* History/retry controls expose uncertain admission. */ }
  }
  function selectCreated(item: TelegramInviteLinkOperationItem) {
    if (item.status !== "SUCCESS" || !item.result || item.channelId !== channelId) return;
    const actor = submittedAccount?.operationId === operations.operation?.id && submittedAccount?.scope === operations.scopeKey ? submittedAccount : null;
    const option: TelegramInviteLinkOption = {
      ...item.result,
      name: item.result.name || item.title,
      telegramChannelId: channelId,
      creatorUsername: actor?.username,
      creatorPhotoUrl: actor?.photoUrl,
    };
    // Only persisted SUCCESS receipts are selectable. No invented counters.
    queryClient.setQueryData<TelegramInviteLinkOption[]>(telegramChannelKeys.inviteLinkInitial(channelId, option.id), [option]);
    onCreated(option);
    setTitle("");
    setOpen(false);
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
        <CirclePlus size={15} /> Create a new invite link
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
        Create invite link in Telegram
      </p>
      <FormField label="Link name" required>
        <Input
          value={title}
          maxLength={32}
          placeholder="e.g. Mutual promotion October"
          onChange={(event) => setTitle(event.target.value)}
          disabled={createPending}
        />
      </FormField>
      <FormField label="MTProto account" required>
        <CustomSelect
          value={selectedAccount?.sourceId ?? ""}
          onChange={setAccountId}
          disabled={sources.isLoading || createPending || !accounts.length}
          placeholder={
            sources.isLoading ? "Loading accounts…" : "Select MTProto account"
          }
          options={accounts.map((account) => ({
            value: account.sourceId,
            label: account.displayName,
            meta: account.role === "OWNER" ? "Channel owner" : "Can manage invite links",
            iconUrl: account.avatarUrl ?? undefined,
            iconFallback: account.displayName,
          }))}
        />
      </FormField>
      <ToggleRow
        checked={requestNeeded}
        onChange={setRequestNeeded}
        activeTone="blue"
        label="Request admin approval"
        description="People join only after an administrator approves their request."
      />
      <ToggleRow
        checked={monthlyFeeEnabled}
        onChange={setMonthlyFeeEnabled}
        activeTone="blue"
        label="Require monthly fee"
        description="Charge a Telegram Stars subscription to join through this link."
      />
      {monthlyFeeEnabled ? (
        <FormField label="Monthly fee (Telegram Stars)" required>
          <Input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            value={monthlyFeeStars}
            onChange={(event) => setMonthlyFeeStars(event.target.value)}
            disabled={createPending}
            placeholder="Telegram validates its current maximum"
          />
        </FormField>
      ) : null}
      <section className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <div>
          <p className="text-sm font-medium text-white">Limit by time period</p>
          <p className="mt-1 text-sm text-neutral-400">
            Unlimited by default. Choose a preset, then refine its date and
            time.
          </p>
        </div>
        <InviteLimitSlider
          label="Invite link time limit"
          value={timeLimitPreset}
          options={timeLimitPresets}
          onChange={selectTimeLimitPreset}
        />
        {timeLimitPreset < 3 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Expiry date" required>
              <DateInput
                value={expiryDate}
                min={localDateParts(new Date()).date}
                onChange={(event) => setExpiryDate(event.target.value)}
                disabled={createPending}
              />
            </FormField>
            <FormField label="Expiry time" required>
              <TimeInput
                value={expiryTime}
                onChange={(event) => setExpiryTime(event.target.value)}
                disabled={createPending}
              />
            </FormField>
          </div>
        ) : null}
      </section>
      <section className="space-y-3 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
        <div>
          <p className="text-sm font-medium text-white">
            Limit by number of users
          </p>
          <p className="mt-1 text-sm text-neutral-400">
            Unlimited by default. Choose a preset or enter an exact count.
          </p>
        </div>
        <InviteLimitSlider
          label="Invite link user limit"
          value={userLimitPreset}
          options={userLimitPresets.map((preset) => ({
            label: preset === null ? "∞" : String(preset),
          }))}
          onChange={selectUserLimitPreset}
        />
        {userLimitPreset < 4 ? (
          <FormField label="Number of users" required>
            <Input
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              value={usageLimit}
              onChange={(event) => setUsageLimit(event.target.value)}
              disabled={createPending}
              placeholder="Telegram validates its current maximum"
            />
          </FormField>
        ) : null}
      </section>
      {sources.isError ? (
        <FormError message="Could not load MTProto accounts for this channel." />
      ) : null}
      {!sources.isLoading && !sources.isError && !accounts.length ? (
        <FormError message="No connected MTProto account can manage invite links for this channel." />
      ) : null}
      <InviteLinkOperationHistory operations={operations.operations} selected={operations.operation} channelId={channelId}
        select={operations.select} cancel={operations.cancel}
        retry={operations.retry} refresh={operations.refresh} busy={operations.busy}
        readError={operations.readError} loading={operations.loading} onSelectResult={selectCreated} />
      {operations.actionError ? <FormError message={operations.commandExpired ? "The unaccepted command has expired. Refresh operation history before creating again." : "Could not confirm the request. Refresh history or retry the exact same parameters; do not create a replacement blindly."} /> : null}
      {unknownTitle ? <FormError message="An earlier request with this name has an uncertain outcome. Verify the original link before creating another." /> : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => setOpen(false)}
        >
          Close
        </Button>
        <Button
          type="button"
          disabled={
            !title.trim() ||
            !selectedAccount ||
            createPending || !operations.ready || (operations.loading || operations.refreshingHistory) || operations.readError || operations.anyActive || unknownTitle ||
            hasInvalidEnabledNumber ||
            (timeLimitPreset < 3 && (!expiryDate || !expiryTime))
          }
          onClick={() => void submit()}
        >
          {createPending ? "Sending request…" : "Create invite link"}
        </Button>
      </div>
    </div>
  );
}
