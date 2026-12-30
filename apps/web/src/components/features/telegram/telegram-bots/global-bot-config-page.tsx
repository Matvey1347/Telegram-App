"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BotBillingProviderConfigView } from "@telegram-system/shared";
import { Check, CircleAlert, Star } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import {
  ErrorState,
  Button,
  Card,
  FormField,
  Input,
  LoadingState,
  PageHeader,
  ToggleRow,
} from "@/components/ui/primitives";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { StripeWebhookSigningSecretLabel } from "./finance/stripe-webhook-events-tooltip";

import { FinanceAiSettings } from "./finance/finance-ai-settings";
import { useUiText } from "@/i18n/ui-text";

type ProviderRow = Awaited<
  ReturnType<typeof botBillingApi.workspaceProviders>
>[number];

export function GlobalBotConfigPage() {
  const tx = useUiText();
  const providers = useQuery({
    queryKey: botBillingKeys.workspaceProviders(),
    queryFn: botBillingApi.workspaceProviders,
  });
  return (
    <AppShell>
      <PageHeader
        title={tx("Global bot configuration")}
        subtitle={tx("Workspace defaults inherited by every bot unless you add a bot-specific override.")}
      />
      {providers.isLoading ? (
        <LoadingState text={tx("Loading integrations")} />
      ) : null}
      {providers.isError ? (
        <ErrorState text={tx("Could not load workspace defaults.")} onRetry={() => void providers.refetch()} />
      ) : null}
      {providers.data ? (
        <div className="space-y-4">
          <FinanceAiSettings />
          <StripeSection
            rows={providers.data.filter((row) => row.provider === "STRIPE")}
          />
          <StarsSection
            row={providers.data.find(
              (row) => row.provider === "TELEGRAM_STARS" && row.mode === "LIVE",
            )}
          />
        </div>
      ) : null}
    </AppShell>
  );
}

function IntegrationTitle({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-950">
        {icon}
      </div>
      <div>
        <h2 className="font-semibold text-white">{title}</h2>
        <p className="mt-0.5 text-sm text-neutral-400">{description}</p>
      </div>
    </div>
  );
}

function StatusBadge({
  status,
}: {
  status?: "NOT_CONFIGURED" | "CONNECTED" | "INVALID";
}) {
  const tx = useUiText();
  if (status === "CONNECTED")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-800 bg-emerald-950/60 px-2 py-1 text-xs font-medium text-emerald-300">
        <Check size={12} />
        {tx("Connected")}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-900 bg-rose-950/60 px-2 py-1 text-xs font-medium text-rose-300">
      <CircleAlert size={12} />
      {status === "INVALID" ? tx("Needs attention") : tx("Not configured")}
    </span>
  );
}

function patchProvider(
  rows: BotBillingProviderConfigView[] | undefined,
  next: BotBillingProviderConfigView,
) {
  if (!rows) return [next];
  return rows.map((row) =>
    row.provider === next.provider && row.mode === next.mode ? next : row,
  );
}

function StripeSection({ rows }: { rows: ProviderRow[] }) {
  const tx = useUiText();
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
          description={tx("Card payments and recurring subscriptions")}
        />
        <div className="flex gap-2">
          <StatusBadge
            status={rows.find((row) => row.mode === "TEST")?.status}
          />
          <StatusBadge
            status={rows.find((row) => row.mode === "LIVE")?.status}
          />
        </div>
      </div>
      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        {(["TEST", "LIVE"] as const).map((mode) => (
          <StripeMode
            key={mode}
            mode={mode}
            row={rows.find((row) => row.mode === mode)}
          />
        ))}
      </div>
    </Card>
  );
}

function StripeMode({
  mode,
  row,
}: {
  mode: "TEST" | "LIVE";
  row?: ProviderRow;
}) {
  const tx = useUiText();
  const qc = useQueryClient();
  const [publicKey, setPublicKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const save = useMutation({
    mutationFn: () =>
      botBillingApi.saveWorkspaceProvider("STRIPE", mode, {
        ...(publicKey ? { publicKey } : {}),
        ...(secretKey ? { secretKey } : {}),
        ...(webhookSecret ? { webhookSecret } : {}),
      }),
    onSuccess: (next) => {
      qc.setQueryData<BotBillingProviderConfigView[]>(
        botBillingKeys.workspaceProviders(),
        (rows) => patchProvider(rows, next),
      );
      setPublicKey("");
      setSecretKey("");
      setWebhookSecret("");
    },
  });
  return (
    <section className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-medium text-white">
            {mode === "TEST" ? tx("Test mode") : tx("Live mode")}
          </h3>
          <p className="mt-0.5 text-xs text-neutral-500">
            {mode === "TEST"
              ? tx("Use sandbox keys while testing checkout.")
              : tx("Processes real customer payments.")}
          </p>
        </div>
        <StatusBadge status={row?.status} />
      </div>
      <div className="mt-4 space-y-3">
        <FormField label={tx("Publishable key")}>
          <Input
            type="password"
            value={publicKey}
            onChange={(event) => setPublicKey(event.target.value)}
            placeholder={
              row?.publicKeyConfigured
                ? row.publicKeyMasked || tx("Configured — leave blank to keep")
                : mode === "TEST"
                  ? tx("pk_test_…")
                  : tx("pk_live_…")
            }
          />
        </FormField>
        <FormField label={tx("Secret or restricted key")}>
          <Input
            type="password"
            value={secretKey}
            onChange={(event) => setSecretKey(event.target.value)}
            placeholder={
              row?.secretKeyConfigured
                ? tx("Configured — leave blank to keep")
                : mode === "TEST"
                  ? tx("sk_test_…")
                  : tx("sk_live_…")
            }
          />
        </FormField>
        <FormField
          label={
            <StripeWebhookSigningSecretLabel
              configured={row?.webhookSecretConfigured}
            />
          }
        >
          <Input
            type="password"
            aria-label={tx("Webhook signing secret")}
            value={webhookSecret}
            onChange={(event) => setWebhookSecret(event.target.value)}
            placeholder={
              row?.webhookSecretConfigured
                ? tx("Configured — leave blank to keep")
                : tx("whsec_…")
            }
          />
        </FormField>
      </div>
      {row?.lastValidationError ? (
        <p className="mt-3 text-xs text-rose-300">{row.lastValidationError}</p>
      ) : null}
      {save.isError ? (
        <p className="mt-3 text-xs text-rose-300">
          {tx("Could not save these Stripe credentials. Check the key types and try again.")}
        </p>
      ) : null}
      <Button
        className="mt-4"
        disabled={save.isPending}
        onClick={() => save.mutate()}
      >
        {save.isPending ? tx("Validating…") : tx("Save and validate")}
      </Button>
    </section>
  );
}

function StarsSection({ row }: { row?: ProviderRow }) {
  const tx = useUiText();
  const qc = useQueryClient();
  const enabled = row?.status === "CONNECTED";
  const toggle = useMutation({
    mutationFn: (next: boolean) =>
      next
        ? botBillingApi.saveWorkspaceProvider("TELEGRAM_STARS", "LIVE", {})
        : botBillingApi.removeWorkspaceProvider("TELEGRAM_STARS", "LIVE"),
    onSuccess: (next) =>
      qc.setQueryData<BotBillingProviderConfigView[]>(
        botBillingKeys.workspaceProviders(),
        (rows) => patchProvider(rows, next),
      ),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <IntegrationTitle
          icon={<Star className="fill-amber-300 text-amber-300" size={22} />}
          title={tx("Telegram Stars")}
          description={tx("Telegram-native payments for digital products and subscriptions")}
        />
        <StatusBadge status={row?.status} />
      </div>
      <ToggleRow
        className="mt-4"
        checked={enabled}
        disabled={toggle.isPending}
        onChange={(next) => toggle.mutate(next)}
        activeTone="blue"
        label={tx("Accept Telegram Stars")}
        description={tx("No additional API keys are required; payments use the connected Telegram bot.")}
      />
      {toggle.isError ? (
        <p className="mt-2 text-xs text-rose-300">
          {tx("Could not update Telegram Stars. Please try again.")}
        </p>
      ) : null}
    </Card>
  );
}
