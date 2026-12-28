"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Check, CircleAlert, Star } from "lucide-react";
import type { BotBillingProviderConfigView } from "@telegram-system/shared";
import { Button, Card, Input, ToggleRow } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import {
  botBillingApi,
  financeAiConfigApi,
} from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";

import { FinanceAiSettings } from "./finance-ai-settings";
import { useBotFinanceText } from "./use-bot-finance-text";
import { useUiText } from "@/i18n/ui-text";

export function FinanceIntegrationsSection({ botId }: { botId: string }) {
  const { say } = useBotFinanceText();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const providers = useQuery({
    queryKey: botBillingKeys.providers(botId),
    queryFn: () => botBillingApi.providers(botId),
  });
  const aiKey = botBillingKeys.financeAi(botId);
  const ai = useQuery({
    queryKey: aiKey,
    queryFn: () => financeAiConfigApi.get(botId),
  });
  const customAi = ai.data?.source === "BOT_OVERRIDE";
  const overrides =
    providers.data?.filter(
      (row) => row.source === "BOT_OVERRIDE" && row.provider === "STRIPE",
    ) ?? [];
  const reset = useMutation({
    mutationFn: async () => {
      for (const row of overrides)
        await botBillingApi.useGlobalProvider(botId, row.provider, row.mode);
      if (customAi)
        client.setQueryData(aiKey, await financeAiConfigApi.reset(botId));
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: botBillingKeys.providers(botId) }),
  });
  const custom = editing || overrides.length > 0 || customAi;
  return (
    <QueryContentState
      isLoading={providers.isLoading}
      isError={providers.isError}
      isEmpty={!providers.data}
      loadingText={say("botFinance.loadingIntegrations")}
      errorText={say("botFinance.integrationsFailed")}
      emptyText={say("botFinance.integrationsEmpty")}
      onRetry={() => {
        void providers.refetch();
      }}
    >
      {providers.data ? (
        <div className="space-y-4">
          <Card>
            <ToggleRow
              label={say("botFinance.custom")}
              description={say("botFinance.customHint")}
              checked={custom}
              disabled={reset.isPending}
              onChange={(value) => {
                setEditing(value);
                if (!value && (overrides.length || customAi)) reset.mutate();
              }}
            />
            {reset.isError && (
              <p role="alert">{say("botFinance.restoreFailed")}</p>
            )}
          </Card>
          <InheritedStripe
            rows={providers.data.filter((row) => row.provider === "STRIPE")}
          />
          {custom &&
            (["TEST", "LIVE"] as const).map((mode) => (
              <StripeOverride key={mode} mode={mode} botId={botId} />
            ))}
          <FinanceAiSettings botId={botId} editable={custom} inline />
          <InheritedStars
            row={providers.data.find(
              (row) => row.provider === "TELEGRAM_STARS" && row.mode === "LIVE",
            )}
          />
        </div>
      ) : null}
    </QueryContentState>
  );
}

function StatusBadge({
  status,
}: {
  status?: "NOT_CONFIGURED" | "CONNECTED" | "INVALID";
}) {
  const { say, v2 } = useBotFinanceText();
  if (status === "CONNECTED")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-800 bg-emerald-950/60 px-2 py-1 text-xs font-medium text-emerald-300">
        <Check size={12} />
        {say("botFinance.connected")}
      </span>
    );
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border border-rose-900 bg-rose-950/60 px-2 py-1 text-xs font-medium text-rose-300 ${v2 ? "whitespace-nowrap" : ""}`}>
      <CircleAlert size={12} />
      {status === "INVALID" ? say("botFinance.attention") : say("botFinance.notConfigured")}
    </span>
  );
}

function IntegrationTitle({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  const { v2 } = useBotFinanceText();
  return (
    <div className="flex items-start gap-3">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center ${v2 ? "" : "rounded-lg border border-neutral-700 bg-neutral-950"}`}>
        {icon}
      </div>
      <div>
        <h2 className="font-semibold text-white">{title}</h2>
        <p className="mt-0.5 text-sm text-neutral-400">{description}</p>
      </div>
    </div>
  );
}

function InheritedStripe({ rows }: { rows: BotBillingProviderConfigView[] }) {
  const tx = useUiText();
  const { say } = useBotFinanceText();
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <IntegrationTitle
          icon={
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#635bff] text-lg font-bold italic text-white">
              S
            </span>
          }
          title={tx("Stripe")}
          description={say("botFinance.stripeHint")}
        />
        <div className="flex gap-2">
          {(["TEST", "LIVE"] as const).map((mode) => (
            <StatusBadge
              key={mode}
              status={rows.find((row) => row.mode === mode)?.status}
            />
          ))}
        </div>
      </div>
      <p className="mt-4 rounded-lg border border-blue-900/70 bg-blue-950/20 px-3 py-2 text-sm text-blue-100">
        {say("botFinance.stripeDefaults")}
      </p>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {(["TEST", "LIVE"] as const).map((mode) => (
          <InheritedStripeMode
            key={mode}
            mode={mode}
            row={rows.find((row) => row.mode === mode)}
          />
        ))}
      </div>
    </Card>
  );
}

function InheritedStripeMode({
  mode,
  row,
}: {
  mode: "TEST" | "LIVE";
  row?: BotBillingProviderConfigView;
}) {
  const tx = useUiText();
  const { say } = useBotFinanceText();
  const connected = row?.status === "CONNECTED";
  return (
    <section className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-medium text-white">
            {mode === "TEST" ? say("botFinance.testMode") : say("botFinance.liveMode")}
          </h3>
          <p className="mt-0.5 text-xs text-neutral-500">
            {mode === "TEST"
              ? say("botFinance.testHint")
              : say("botFinance.liveHint")}
          </p>
        </div>
        <StatusBadge status={row?.status} />
      </div>
      <dl className="mt-4 space-y-2 text-sm">
        <ConfigLine
          label={say("botFinance.configuration")}
          value={
            connected
              ? row?.source === "BOT_OVERRIDE"
                ? say("botFinance.custom")
                : say("botFinance.inherited")
              : say("botFinance.noGlobal")
          }
        />
        <ConfigLine
          label={say("botFinance.publicKey")}
          value={
            row?.publicKeyConfigured
              ? row.publicKeyMasked || say("botFinance.configured")
              : say("botFinance.notConfigured")
          }
        />
        <ConfigLine
          label={say("botFinance.secretKey")}
          value={row?.secretKeyConfigured ? say("botFinance.configured") : say("botFinance.notConfigured")}
        />
        <ConfigLine
          label={say("botFinance.webhookSecret")}
          value={row?.webhookSecretConfigured ? say("botFinance.configured") : say("botFinance.notConfigured")}
        />
      </dl>
      {row?.webhookPath && (
        <p className="mt-3 break-all text-xs text-neutral-400">
          {tx("Webhook:")} <code>{row.webhookPath}</code>
        </p>
      )}
      {row?.lastValidationError ? (
        <p className="mt-3 text-xs text-rose-300">{row.lastValidationError}</p>
      ) : null}
    </section>
  );
}

function ConfigLine({ label, value }: { label: string; value: string }) {
  const { v2 } = useBotFinanceText();
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-neutral-800 px-3 py-2">
      <dt className="text-neutral-400">{label}</dt>
      <dd className={`text-right text-neutral-200 ${v2 ? "wrap-anywhere" : "truncate"}`}>{value}</dd>
    </div>
  );
}

function InheritedStars({ row }: { row?: BotBillingProviderConfigView }) {
  const tx = useUiText();
  const { say } = useBotFinanceText();
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <IntegrationTitle
          icon={<Star size={20} className="text-amber-300" />}
          title={tx("Telegram Stars")}
          description={say("botFinance.starsHint")}
        />
        <StatusBadge status={row?.status} />
      </div>
      <p className="mt-4 rounded-lg border border-neutral-800 bg-neutral-950/40 px-3 py-2 text-sm text-neutral-300">
        {row?.status === "CONNECTED"
          ? say("botFinance.starsOn")
          : say("botFinance.starsOff")}
      </p>
    </Card>
  );
}

function StripeOverride({
  botId,
  mode,
}: {
  botId: string;
  mode: "TEST" | "LIVE";
}) {
  const { say } = useBotFinanceText();
  const client = useQueryClient();
  const [secret, setSecret] = useState("");
  const [webhook, setWebhook] = useState("");
  const save = useMutation({
    mutationFn: () =>
      botBillingApi.saveProvider(botId, "STRIPE", mode, {
        secretKey: secret.trim() || undefined,
        webhookSecret: webhook.trim() || undefined,
      }),
    onSuccess: async () => {
      setSecret("");
      setWebhook("");
      await client.invalidateQueries({
        queryKey: botBillingKeys.providers(botId),
      });
    },
  });
  return (
    <Card className="space-y-3">
      <h3 className="font-medium">{say("botFinance.customStripe", { mode })}</h3>
      <Input
        type="password"
        aria-label={say("botFinance.stripeSecret", { mode })}
        placeholder={say("botFinance.secretKey")}
        value={secret}
        onChange={(event) => setSecret(event.target.value)}
      />
      <Input
        type="password"
        aria-label={say("botFinance.stripeWebhook", { mode })}
        placeholder={say("botFinance.webhookSecret")}
        value={webhook}
        onChange={(event) => setWebhook(event.target.value)}
      />
      <Button
        disabled={save.isPending || !(secret.trim() || webhook.trim())}
        onClick={() => save.mutate()}
      >
        {say("botFinance.saveMode", { mode })}
      </Button>
      {save.isError && (
        <p role="alert" className="text-rose-300">
          {say("botFinance.stripeFailed")}
        </p>
      )}
    </Card>
  );
}
