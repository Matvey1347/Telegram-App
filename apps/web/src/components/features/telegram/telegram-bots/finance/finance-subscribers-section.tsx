"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BotBillingUserPage } from "@telegram-system/shared";
import { Gift, Search, Settings2, UserRound } from "lucide-react";
import {
  Button,
  Card,
  CurrencySelect,
  FormField,
  Input,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import {
  botBillingApi,
  type BotBillingUsersQuery,
} from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { formatAiCost, formatBillingDate } from "./finance-billing-format";
import { financeAdminTimezoneOptions } from "@/lib/features/finance/finance-admin-timezones";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { useBotFinanceText } from "./use-bot-finance-text";
import { useUiText } from "@/i18n/ui-text";

type FinanceUser = BotBillingUserPage["items"][number];

export function FinanceSubscribersSection({ botId, environment = "PRODUCTION" }: {
  botId: string;
  environment?: "LOCAL" | "PRODUCTION";
}) {
  const { say } = useBotFinanceText();
  const [query, setQuery] = useState<BotBillingUsersQuery>({
    environment,
  });
  const [history, setHistory] = useState<string[]>([]);
  const [selected, setSelected] = useState<FinanceUser | null>(null);
  const effectiveQuery = query;
  const users = useQuery({
    queryKey: botBillingKeys.users(botId, effectiveQuery),
    queryFn: () => botBillingApi.users(botId, effectiveQuery),
  });
  const next = () => {
    if (!users.data?.nextCursor) return;
    setHistory((value) => [...value, query.cursor ?? ""]);
    setQuery((value) => ({ ...value, cursor: users.data!.nextCursor! }));
  };
  const previous = () => {
    const cursor = history.at(-1);
    setHistory((value) => value.slice(0, -1));
    setQuery((value) => ({ ...value, cursor: cursor || undefined }));
  };
  return (
    <div className="space-y-4">
      <Card className="p-3">
        <label className="relative block max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
            size={16}
          />
          <Input
            className="pl-9"
            value={query.search ?? ""}
            onChange={(event) => {
              setHistory([]);
              setQuery({
                environment,
                search: event.target.value || undefined,
              });
            }}
            placeholder={say("botFinance.search")}
          />
        </label>
      </Card>
      <QueryContentState
        isLoading={users.isLoading}
        isError={users.isError}
        isEmpty={!users.data?.items.length}
        loadingText={say("botFinance.loadingUsers")}
        errorText={say("botFinance.usersFailed")}
        emptyText={say("botFinance.noUsers")}
        onRetry={() => void users.refetch()}
      >
        <div className="grid gap-3 xl:grid-cols-2">
          {users.data?.items.map((user) => (
            <UserCard
              key={user.id}
              user={user}
              onManage={() => setSelected(user)}
            />
          ))}
        </div>
      </QueryContentState>
      {users.data ? (
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            disabled={!history.length || users.isFetching}
            onClick={previous}
          >
            {say("botFinance.previous")}
          </Button>
          <Button
            variant="secondary"
            disabled={!users.data.nextCursor || users.isFetching}
            onClick={next}
          >
            {say("botFinance.next")}
          </Button>
        </div>
      ) : null}
      <UserSupportModal
        key={selected?.id ?? "closed"}
        botId={botId}
        user={selected}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

function UserCard({
  user,
  onManage,
}: {
  user: FinanceUser;
  onManage: () => void;
}) {
  const tx = useUiText();
  const { say, locale } = useBotFinanceText();
  const name = user.username
    ? `@${user.username}`
    : [user.firstName, user.lastName].filter(Boolean).join(" ") ||
      user.telegramUserId;
  return (
    <Card className="flex items-center gap-3 p-3">
      <TelegramEntityAvatar
        imageUrl={
          user.username
            ? `https://t.me/i/userpic/320/${user.username.replace(/^@+/, "")}.jpg`
            : undefined
        }
        alt={name}
        kind="person"
        size="md"
        fallback={
          <span className="text-lg" aria-hidden>
            {user.subscription ? "💎" : "👤"}
          </span>
        }
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-white">{name}</p>
        <p className="truncate text-xs text-neutral-500">
          {tx("ID")} {user.telegramUserId} ·{" "}
          {user.profile?.locale.toUpperCase() ?? say("botFinance.noProfile")} ·{" "}
          {say("botFinance.seen", { date: formatBillingDate(user.lastInteractionAt, locale) })}
        </p>
        <p className="mt-1 text-xs text-neutral-400">
          {user.subscription
            ? `${user.subscription.plan?.name ?? say("botFinance.subscription")} · ${say(`botFinance.${user.subscription.status}`)}`
            : say("botFinance.freeUser")}
          {user.profile && !user.profile.onboardingCompleted
            ? say("botFinance.onboarding")
            : ""}
        </p>
        {user.aiUsage && (
          <p className="mt-1 text-xs text-neutral-400">
            {say("botFinance.userAi", { requests: user.aiUsage.requests, cost: formatAiCost(user.aiUsage.estimatedCostMicros) })}
            {user.aiUsage.unpricedRequests > 0 && say("botFinance.unpriced", { count: user.aiUsage.unpricedRequests })}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onManage}
        aria-label={say("botFinance.manage", { name })}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-700 text-neutral-300 hover:bg-neutral-800"
      >
        <Settings2 size={17} />
      </button>
    </Card>
  );
}

export function UserSupportModal({
  botId,
  user,
  onClose,
}: {
  botId: string;
  user: FinanceUser | null;
  onClose: () => void;
}) {
  const tx = useUiText();
  const { say } = useBotFinanceText();
  const client = useQueryClient();
  const lifetimeGift = user?.lifetimeGift;
  const [giftConflict, setGiftConflict] = useState(false);
  const [planId, setPlanId] = useState("");
  const [duration, setDuration] = useState("30");
  const [locale, setLocale] = useState(user?.profile?.locale ?? "en");
  const [currency, setCurrency] = useState(
    user?.profile?.defaultCurrency ?? "UAH",
  );
  const [timezone, setTimezone] = useState(
    user?.profile?.timezone ?? "Europe/Warsaw",
  );
  const timezoneOptions = financeAdminTimezoneOptions(timezone);
  const plans = useQuery({
    queryKey: botBillingKeys.plans(botId),
    queryFn: () => botBillingApi.plans(botId),
    enabled: Boolean(user),
  });
  const refresh = () =>
    client.invalidateQueries({ queryKey: botBillingKeys.root(botId) });
  const grant = useMutation({
    mutationFn: () => {
      if (!user || !planId) throw new Error("Select a plan");
      const expiresAt =
        duration === "never"
          ? undefined
          : new Date(Date.now() + Number(duration) * 86_400_000).toISOString();
      return botBillingApi.grant(botId, {
        telegramBotUserId: user.id,
        planId,
        source: "GIFT",
        reason: "Support gift from Finance admin",
        idempotencyKey: crypto.randomUUID(),
        expiresAt,
      });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: (error) => {
      const code = (error as { response?: { data?: { code?: string } } })?.response?.data?.code;
      if (code === "LIFETIME_GIFT_EXISTS") {
        setGiftConflict(true);
        void refresh();
      }
    },
  });
  const repair = useMutation({
    mutationFn: ({ resetOnboarding }: { resetOnboarding: boolean }) => {
      if (!user) throw new Error("User is required");
      return botBillingApi.updateUserProfile(botId, user.id, {
        locale: locale as "uk" | "ru" | "en",
        currency,
        timezone,
        resetOnboarding,
      });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  const displayName = user?.username
    ? `@${user.username}`
    : user?.firstName || say("botFinance.financeUser");
  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      loading={grant.isPending || repair.isPending}
      title={say("botFinance.supportTitle", { name: displayName })}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {say("botFinance.close")}
          </Button>
          <Button loading={grant.isPending} disabled={!planId || Boolean(lifetimeGift) || giftConflict} onClick={() => grant.mutate()}>
            {say("botFinance.giftAccess")}
          </Button>
          {user?.profile ? (
            <>
              <Button
                loading={repair.isPending && repair.variables?.resetOnboarding === false}
                onClick={() => repair.mutate({ resetOnboarding: false })}
              >
                {say("botFinance.saveProfile")}
              </Button>
              <Button
                variant="secondary"
                loading={repair.isPending && repair.variables?.resetOnboarding === true}
                onClick={() => repair.mutate({ resetOnboarding: true })}
              >
                {say("botFinance.resetOnboarding")}
              </Button>
            </>
          ) : null}
        </div>
      }
    >
      <div className="space-y-5">
        <section>
          {lifetimeGift && <p className="mb-3 text-sm">{say("botFinance.lifetimeGift", { plan: lifetimeGift.plan?.name ?? say("botFinance.subscription") })}</p>}
          <div className="mb-2 flex items-center gap-2">
            <Gift size={17} className="text-sky-300" />
            <h3 className="font-medium">{say("botFinance.giftTitle")}</h3>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label={say("botFinance.plan")}>
              <Select
                value={planId}
                onChange={(event) => setPlanId(event.target.value)}
              >
                <option value="">{say("botFinance.selectPlan")}</option>
                {plans.data
                  ?.filter((plan) => plan.isActive)
                  .map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name}
                    </option>
                  ))}
              </Select>
            </FormField>
            <FormField label={say("botFinance.duration")}>
              <Select
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
              >
                <option value="30">{say("botFinance.days30")}</option>
                <option value="90">{say("botFinance.days90")}</option>
                <option value="365">{say("botFinance.oneYear")}</option>
                <option value="never">{say("botFinance.forever")}</option>
              </Select>
            </FormField>
          </div>
          {grant.isError ? (
            <p className="mt-2 text-sm text-rose-300">
              {say(giftConflict ? "botFinance.lifetimeGiftConflict" : "botFinance.grantFailed")}
            </p>
          ) : null}
        </section>
        <section className="border-t border-neutral-800 pt-4">
          <div className="mb-2 flex items-center gap-2">
            <UserRound size={17} className="text-sky-300" />
            <h3 className="font-medium">{say("botFinance.repairTitle")}</h3>
          </div>
          {user?.profile ? (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <FormField label={say("botFinance.language")}>
                  <Select
                    value={locale}
                    onChange={(event) => setLocale(event.target.value)}
                  >
                    <option value="en">{tx("English")}</option>
                    <option value="ru">Русский</option>
                    <option value="uk">Українська</option>
                  </Select>
                </FormField>
                <FormField label={say("botFinance.currency")}>
                  <CurrencySelect
                    value={currency}
                    onChange={setCurrency}
                    currencies={["UAH", "USD", "EUR", "PLN"]}
                  />
                </FormField>
                <FormField label={say("botFinance.timezone")}>
                  <Select
                    value={timezone}
                    onChange={(event) => setTimezone(event.target.value)}
                  >
                    {timezoneOptions.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
              {repair.isError ? (
                <p className="mt-2 text-sm text-rose-300">
                  {say("botFinance.repairFailed")}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-neutral-400">
              {say("botFinance.noProfileHint")}
            </p>
          )}
        </section>
      </div>
    </Modal>
  );
}
