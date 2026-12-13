"use client";

import { useEffect, type ComponentType } from "react";
import { writeSessionHint } from "@finance-web/lib/session-hint";
import { GroshlyApp } from "@finance-web/groshly/main";
import { GroshlyLoadingScreen } from "@finance-web/components/groshly-loading-screen";
import { GroshlyStartupError } from "@finance-web/components/groshly-startup-error";
import { GroshlyDeviceTransferLogin } from "@finance-web/components/groshly-device-transfer";
import type { InvestmentMovement } from "@finance-web/components/groshly-investment-movement";
import type { TelegramMiniAppBootstrap } from "@consumer-finance/web/components/hooks/use-telegram-mini-app-bootstrap";
import { ConsumerFinanceLogin } from "@consumer-finance/web/components/app/consumer-finance-login";
import { useFinanceBotBranding } from "@consumer-finance/web/components/hooks/use-finance-bot-branding";
import type { ConsumerFinanceSettingsInput, FinanceLocale } from "@telegram-system/shared";
import { groshlyInvestmentActions } from "./groshly-finance/investment-actions";
import { groshlyLedgerActions } from "./groshly-finance/ledger-actions";
import { loadMoreGroshly } from "./groshly-finance/load-more";
import { groshlyPlanningActions } from "./groshly-finance/planning-actions";
import { useGroshlyReadModel } from "./groshly-finance/use-read-model";

import type { GroshlySnapshot } from "./groshly-finance/snapshot";

function BrowserLoginRedirect() {
  useEffect(() => {
    window.location.replace("/login");
  }, []);
  return <GroshlyLoadingScreen />;
}

const GroshlyRoot = GroshlyApp as ComponentType<{
  financeBotId: string;
  assistantProfileId: string;
  financeIdentityScope: string;
  financeTelegramInitData?: string;
  supportBotUsername?: string;
  financeTimezone: string;
  financeLocale: FinanceLocale;
  onAssistantLedgerChange: () => void;
  initialData: GroshlySnapshot;
  logoUrl: string;
  faviconUrl: string;
  faviconLightUrl?: string;
  telegramAuthenticated: boolean;
  onRefresh: () => Promise<GroshlySnapshot>;
  onSaveInvestmentMovement: (
    input: InvestmentMovement,
  ) => Promise<GroshlySnapshot>;
  onEditInvestment: (input: {
    id: string;
    name: string;
    emoji: string;
  }) => Promise<GroshlySnapshot>;
  onArchiveInvestment: (id: string) => Promise<GroshlySnapshot>;
  onCloseInvestment: (input: {
    id: string;
    closedAt: string;
    accountId?: string;
    finalReturn: number;
    note: string;
    idempotencyKey: string;
  }) => Promise<GroshlySnapshot>;
  onSaveCategory: (input: {
    id?: string;
    values: Record<string, unknown>;
    previous?: Record<string, unknown> | null;
  }) => Promise<GroshlySnapshot>;
  onSaveLedgerEntry: ReturnType<typeof groshlyLedgerActions>["saveLedgerEntry"];
  onDeleteLedgerEntry: (input: {
    id: string;
    type: string;
  }) => Promise<GroshlySnapshot>;
  onSaveRegularPayment: ReturnType<
    typeof groshlyPlanningActions
  >["saveRegularPayment"];
  onChangeRegularPayment: (input: {
    id: string;
    action: "pause" | "resume" | "cancel";
  }) => Promise<GroshlySnapshot>;
  onSaveDebt: (input: {
    id?: string;
    values: Record<string, unknown>;
  }) => Promise<GroshlySnapshot>;
  onDeleteDebt: (id: string) => Promise<GroshlySnapshot>;
  onSettleDebt: ReturnType<typeof groshlyPlanningActions>["settleDebt"];
  onSaveSettings: (
    input: Partial<ConsumerFinanceSettingsInput>,
  ) => Promise<GroshlySnapshot>;
  onArchiveEntity: (input: {
    kind: "account" | "category";
    id: string;
    restore: boolean;
  }) => Promise<GroshlySnapshot>;
  onLoadMore: (
    kind: "transactions" | "analytics" | "debts" | "recurring" | "investments",
  ) => Promise<GroshlySnapshot>;
  onOpenInvestment: (id: string) => Promise<{
    id: string;
    name: string;
    emoji: string;
    currency: string;
    invested: number;
    returned: number;
    value: number;
    status: string;
    closedAt: string;
    description: string;
    historyPartial?: boolean;
    events: Array<{
      id: string;
      date: string;
      at?: string;
      createdAt?: string;
      type: string;
      amount: number;
      accountId?: string | null;
    }>;
  }>;
}>;

export function GroshlyFinanceApp({
  botId,
  bootstrap,
  supportBotUsername,
}: {
  supportBotUsername?: string;
  botId: string;
  bootstrap: Extract<TelegramMiniAppBootstrap, { status: "ready" | "browser" }>;
}) {
  const model = useGroshlyReadModel(botId, bootstrap);
  const {
    queryClient,
    financeData,
    history,
    groshlyReadKey,
    identityScope,
    snapshot,
    refreshSnapshot,
  } = model;
  const { logoUrl, faviconUrl, faviconLightUrl } = useFinanceBotBranding(
    botId,
    model.verified,
  );
  const { archiveEntity, saveCategory, saveLedgerEntry, deleteLedgerEntry } =
    groshlyLedgerActions(botId, model);
  const {
    closeInvestment,
    saveInvestmentMovement,
    replaceInvestment,
    openInvestment,
  } = groshlyInvestmentActions(botId, model);
  const {
    saveRegularPayment,
    changeRegularPayment,
    saveDebt,
    deleteDebt,
    settleDebt,
    saveSettings,
  } = groshlyPlanningActions(botId, model);

  const sessionKnown = financeData.isFetchedAfterMount && !financeData.isError;
  const sessionAuthenticated = Boolean(financeData.data?.authenticated);
  useEffect(() => {
    if (sessionKnown) writeSessionHint(sessionAuthenticated);
  }, [sessionKnown, sessionAuthenticated]);

  if (!financeData.isFetchedAfterMount) {
    return <GroshlyLoadingScreen />;
  }
  if (
    financeData.isError ||
    (bootstrap.status === "ready" && !financeData.data?.authenticated)
  ) {
    return (
      <GroshlyStartupError
        telegram={bootstrap.status === "ready"}
        onRetry={() => window.location.reload()}
      />
    );
  }
  if (!financeData.data?.authenticated) {
    if (
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/app")
    )
      return <BrowserLoginRedirect />;
    const openApp = () => {
      void queryClient.invalidateQueries({ queryKey: groshlyReadKey });
    };
    return (
      <ConsumerFinanceLogin
        botId={botId}
        onAuthenticated={openApp}
        renderDeviceTransfer={(locale) => (
          <GroshlyDeviceTransferLogin
            botId={botId}
            locale={locale}
            onAuthenticated={openApp}
          />
        )}
      />
    );
  }
  if (!snapshot) {
    return <GroshlyStartupError onRetry={() => void financeData.refetch()} />;
  }
  return (
    <GroshlyRoot
      key={financeData.data.profile.id}
      financeBotId={botId}
      assistantProfileId={financeData.data.profile.id}
      supportBotUsername={supportBotUsername}
      financeTimezone={financeData.data.profile.timezone}
      financeLocale={financeData.data.profile.locale}
      onAssistantLedgerChange={() => {
        void financeData.refetch();
        void history.refetch();
      }}
      financeIdentityScope={identityScope}
      financeTelegramInitData={
        bootstrap.status === "ready" ? bootstrap.initData : undefined
      }
      initialData={snapshot}
      logoUrl={logoUrl}
      faviconUrl={faviconUrl}
      faviconLightUrl={faviconLightUrl}
      telegramAuthenticated={financeData.data.authenticated}
      onRefresh={refreshSnapshot}
      onCloseInvestment={closeInvestment}
      onSaveInvestmentMovement={saveInvestmentMovement}
      onEditInvestment={(input) => replaceInvestment(input.id, "edit", input)}
      onArchiveInvestment={(id) => replaceInvestment(id, "archive")}
      onSaveCategory={saveCategory}
      onSaveLedgerEntry={saveLedgerEntry}
      onDeleteLedgerEntry={deleteLedgerEntry}
      onSaveRegularPayment={saveRegularPayment}
      onChangeRegularPayment={changeRegularPayment}
      onSaveDebt={saveDebt}
      onDeleteDebt={deleteDebt}
      onSettleDebt={settleDebt}
      onSaveSettings={saveSettings}
      onArchiveEntity={archiveEntity}
      onLoadMore={(kind) => loadMoreGroshly(botId, model, kind)}
      onOpenInvestment={openInvestment}
    />
  );
}
