"use client";

import { formatDateTime } from "@/lib/date-format";

import { useId, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useModalAction } from "@/hooks/use-modal-action";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TelegramChannelSyncProgressItem } from "@telegram-system/shared";
import { useForm } from "react-hook-form";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import {
  telegramBotsApi,
  telegramUserAccountsApi,
  type TelegramBot,
  type TelegramUserAccount,
  type TelegramUserAccountSyncDialogsResponse,
} from "@/lib/api";
import { scheduleProgressDismiss, syncProgressToToast } from "@/lib/progress";
import {
  Button,
  ConfirmDeleteModal,
  EmptyState,
  EntityCard,
  FormField,
  IconButton,
  Input,
  LoadingState,
  MasonryGrid,
  Modal,
} from "@/components/ui/primitives";
import { useAppToast } from "@/providers/toast-provider";
import { invalidateTelegramAccessQueries } from "@/lib/features/telegram/telegram-query-invalidation";
import { telegramAccountKeys } from "@/lib/query-keys";
import {
  isTelegramSmsUnavailableError,
  telegramLoginCodeDeliveryMessage,
} from "./telegram-account-session-recovery";
import { TelegramAccountCodeModal } from "./telegram-account-code-modal";
import { TelegramAccountPasswordModal } from "./telegram-account-password-modal";
import { useTelegramAccountQrRecovery } from "./use-telegram-account-qr-recovery";
import { TelegramMtprotoAccountCard } from "./telegram-mtproto-account-card";
import {
  AccessBadge,
  formatRole,
  roleTooltip,
  TelegramSourceChannelAccessList,
} from "./telegram-source-channel-access-list";
import { TelegramSyncChannelsReviewModal } from "./telegram-sync-channels-review-modal";
import { useUiText } from "@/i18n/ui-text";
import { useWindowText } from "./use-window-text";

function errorMessage(error: unknown, fallback: string) {
  const responseError = error as { response?: { data?: { message?: string } } };
  return responseError?.response?.data?.message || fallback;
}

export function MtprotoAccountsPanel({
  createOpen,
  onCreateClose,
}: {
  createOpen: boolean;
  onCreateClose: () => void;
}) {
  const tx = useUiText();
  const { say } = useWindowText();
  const qc = useQueryClient();
  const { user, workspace } = useAuth();
  const access = workspace?.access;
  const canManageAny =
    !!access?.isOwner || !!access?.permissionKeys.includes("mtproto.manageAny");
  const canManageOwn = !!access?.permissionKeys.includes("mtproto.manageOwn");
  const { pushToast, setProgress, clearProgress } = useAppToast();
  const [codeTarget, setCodeTarget] = useState<TelegramUserAccount | null>(
    null,
  );
  const [passwordTarget, setPasswordTarget] =
    useState<TelegramUserAccount | null>(null);
  const qrRecovery = useTelegramAccountQrRecovery({
    onNeedPassword: setPasswordTarget,
    pushToast,
  });
  const [lastCodeViaApp, setLastCodeViaApp] = useState<boolean | null>(null);
  const [smsUnavailable, setSmsUnavailable] = useState(false);
  const [deleting, setDeleting] = useState<TelegramUserAccount | null>(null);
  const [syncReview, setSyncReview] = useState<{
    account: TelegramUserAccount;
    response: TelegramUserAccountSyncDialogsResponse;
  } | null>(null);
  const {
    data = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: telegramAccountKeys.accounts(),
    queryFn: telegramUserAccountsApi.list,
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  const loginAction = useModalAction();
  const [loginAccountId, setLoginAccountId] = useState<string | null>(null);
  const startLogin = async ({
    account,
    phone,
    delivery = "APP",
  }: {
    account: TelegramUserAccount;
    phone?: string;
    delivery?: "APP" | "SMS";
  }) => {
    if (loginAction.pending) return;
    setLoginAccountId(account.id);
    const result = await loginAction.run(
      () => telegramUserAccountsApi.startLogin(account.id, phone, delivery),
      {
        successMessage: telegramLoginCodeDeliveryMessage,
        errorMessage: (error) => {
          if (delivery === "SMS" && isTelegramSmsUnavailableError(error)) {
            setSmsUnavailable(true);
            return tx("Telegram does not allow SMS delivery for this account. Check the official Telegram service chat on an authorized device.");
          }
          return errorMessage(error, tx("Failed to start login."));
        },
      },
    );
    setLoginAccountId(null);
    if (result.status !== "success") return;
    const response = result.value;
    const pendingAccount = {
      ...account,
      status: "needs_code" as const,
      lastErrorMessage: undefined,
    };
    qc.setQueryData<TelegramUserAccount[]>(
      telegramAccountKeys.accounts(),
      (current = []) =>
        current.map((item) =>
          item.id === pendingAccount.id ? pendingAccount : item,
        ),
    );
    setCodeTarget(pendingAccount);
    setLastCodeViaApp(response.isCodeViaApp);
    setSmsUnavailable(response.smsUnavailable === true);
  };
  const createMutation = useMutation({
    mutationFn: telegramUserAccountsApi.create,
    onSuccess: (account: TelegramUserAccount) => {
      void invalidateTelegramAccessQueries(qc);
      onCreateClose();
      void startLogin({ account });
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to create account.")), "error"),
  });
  const synchronizeAccountMutation = useMutation({
    mutationFn: (id: string) => telegramUserAccountsApi.synchronizeProfile(id),
    onSuccess: (updatedAccount: TelegramUserAccount) => {
      qc.setQueryData<TelegramUserAccount[]>(
        telegramAccountKeys.accounts(),
        (current = []) =>
          current.map((account) =>
            account.id === updatedAccount.id ? updatedAccount : account,
          ),
      );
      void invalidateTelegramAccessQueries(qc);
      pushToast(tx("Account synchronized with Telegram."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to synchronize account.")), "error"),
  });
  const syncMutation = useMutation<
    { accountId: string; response: TelegramUserAccountSyncDialogsResponse },
    unknown,
    TelegramUserAccount
  >({
    mutationFn: async (account: TelegramUserAccount) => {
      const progressId = `telegram-user-sync:${account.id}`;
      setProgress({
        id: progressId,
        title: tx("Sync {name}", { name: accountDisplayName(account) }),
        current: 0,
        total: 3,
        message: tx("Starting sync…"),
        iconUrl: account.photoUrl || undefined,
      });
      try {
        const response = await telegramUserAccountsApi.syncDialogsWithProgress(
          account.id,
          (item: { message?: string }, current, total) => {
            setProgress({
              id: progressId,
              title: tx("Sync {name}", { name: accountDisplayName(account) }),
              current,
              total,
              message: item.message || tx("Syncing Telegram channels…"),
              iconUrl: account.photoUrl || undefined,
            });
          },
        );
        setProgress({
          id: progressId,
          title: tx("Sync {name}", { name: accountDisplayName(account) }),
          current: 3,
          total: 3,
          message: tx("Channel sync completed"),
          completed: true,
          successCount: 1,
          failedCount: 0,
          skippedCount: 0,
          iconUrl: account.photoUrl || undefined,
        });
        scheduleProgressDismiss(clearProgress, progressId);
        return { accountId: account.id, response };
      } catch (error) {
        clearProgress(progressId);
        throw error;
      }
    },
    onSuccess: ({ accountId, response }) => {
      void invalidateTelegramAccessQueries(qc);
      const account = data.find((item) => item.id === accountId);
      if (account) setSyncReview({ account, response });
      pushToast(response.message || tx("Admin channels synced."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to sync admin channels.")), "error"),
  });
  const importAction = useModalAction();
  const importChannels = async ({
    account,
    channelIds,
  }: {
    account: TelegramUserAccount;
    channelIds: string[];
  }) => {
    const result = await importAction.run(
      async () => {
        const progressId = `telegram-user-import:${account.id}:${Date.now()}`;
        const totalProgress = Math.max(1, channelIds.length * 100);
        setProgress({
          id: progressId,
          title: tx("Import from {name}", { name: accountDisplayName(account) }),
          current: 0,
          total: totalProgress,
          message: tx("Starting import…"),
          iconUrl: account.photoUrl || undefined,
        });
        try {
          const response =
            await telegramUserAccountsApi.importChannelsWithProgress(
              account.id,
              channelIds.map((telegramChannelId) => ({ telegramChannelId })),
              (item: TelegramChannelSyncProgressItem, current, total) => {
                setProgress(
                  syncProgressToToast({
                    id: progressId,
                    title: tx("Import from {name}", { name: accountDisplayName(account) }),
                    item,
                    current,
                    total,
                    iconUrl: account.photoUrl || undefined,
                  }),
                );
              },
            );
          setProgress({
            id: progressId,
            title: tx("Import from {name}", { name: accountDisplayName(account) }),
            current: totalProgress,
            total: totalProgress,
            message: tx("Channel import completed"),
            completed: true,
            successCount: 1,
            failedCount: 0,
            skippedCount: 0,
            iconUrl: account.photoUrl || undefined,
          });
          scheduleProgressDismiss(clearProgress, progressId);
          return response;
        } catch (error) {
          clearProgress(progressId);
          throw error;
        }
      },
      {
        successMessage: (response) => response.message || tx("Channels added."),
        errorMessage: (error) => errorMessage(error, tx("Failed to add channels.")),
      },
    );
    if (result.status !== "success") return;
    void invalidateTelegramAccessQueries(qc);
    setSyncReview(null);
  };
  const deleteMutation = useMutation({
    mutationFn: (id: string) => telegramUserAccountsApi.remove(id),
    onSuccess: () => {
      void invalidateTelegramAccessQueries(qc);
      setDeleting(null);
      pushToast(tx("Account deleted."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to delete account.")), "error"),
  });

  return (
    <>
      {isLoading && !data.length ? <LoadingState /> : null}
      <MasonryGrid>
        {data.map((account) => {
          const isStartingLogin =
            loginAction.pending && loginAccountId === account.id;
          return (
            <TelegramMtprotoAccountCard
              key={account.id}
              account={account}
              canManage={
                canManageAny ||
                (canManageOwn &&
                  !!user &&
                  account.assignedMember?.userId === user.id)
              }
              isStartingLogin={isStartingLogin}
              onStartLogin={() => void startLogin({ account })}
              onRefreshQr={() => qrRecovery.openQr(account)}
              onEnterCode={() => setCodeTarget(account)}
              onPassword={() => setPasswordTarget(account)}
              onSynchronize={() =>
                synchronizeAccountMutation.mutate(account.id)
              }
              onSync={() => syncMutation.mutate(account)}
              onDelete={() => setDeleting(account)}
            >
              <TelegramSourceChannelAccessList
                sourceId={account.id}
                sourceType="MTPROTO"
                queryFn={() => telegramUserAccountsApi.channels(account.id)}
              />
            </TelegramMtprotoAccountCard>
          );
        })}
      </MasonryGrid>
      {!isLoading && !error && !data.length ? (
        <EmptyState text={tx("No MTProto accounts")} />
      ) : null}
      <CreateMtprotoModal
        open={createOpen && (canManageAny || canManageOwn)}
        onClose={onCreateClose}
        pending={createMutation.isPending}
        onSubmit={(values) => createMutation.mutate(values)}
      />
      <TelegramAccountCodeModal
        open={!!codeTarget}
        account={codeTarget}
        onClose={() => setCodeTarget(null)}
        onNeedPassword={() => {
          setPasswordTarget(codeTarget);
          setCodeTarget(null);
        }}
        onDone={() => {
          void invalidateTelegramAccessQueries(qc);
          setCodeTarget(null);
        }}
        onResend={() => codeTarget && void startLogin({ account: codeTarget })}
        onSendSms={() =>
          codeTarget &&
          void startLogin({
            account: codeTarget,
            delivery: "SMS",
          })
        }
        showSmsFallback={lastCodeViaApp !== false && !smsUnavailable}
        isResending={loginAction.pending}
        pushToast={pushToast}
      />
      <TelegramAccountPasswordModal
        open={!!passwordTarget}
        account={passwordTarget}
        onClose={() => setPasswordTarget(null)}
        onDone={() => {
          void invalidateTelegramAccessQueries(qc);
          setPasswordTarget(null);
        }}
        pushToast={pushToast}
      />
      {qrRecovery.modal}
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={deleting?.label || ""}
        description={tx("This will remove Telegram user session for this workspace.")}
        onClose={() => setDeleting(null)}
        autoCloseOnConfirm={false}
        pending={deleteMutation.isPending}
        onConfirm={() =>
          deleting ? deleteMutation.mutateAsync(deleting.id) : undefined
        }
        label={tx("Delete")}
      />
      {syncReview ? (
        <TelegramSyncChannelsReviewModal
          account={syncReview.account}
          accountName={accountDisplayName(syncReview.account)}
          response={syncReview.response}
          isSaving={importAction.pending}
          onClose={() => setSyncReview(null)}
          onSubmit={(channelIds) =>
            void importChannels({
              account: syncReview.account,
              channelIds,
            })
          }
          renderRoleBadge={(channel) => (
            <AccessBadge
              label={formatRole(channel.role, say)}
              tip={roleTooltip(channel.role, "MTPROTO", tx)}
            />
          )}
          renderNewCountBadge={(count) => (
            <AccessBadge
              label={tx("{count} new", { count })}
              tip={tx("Channels found in this Telegram account that are not in this workspace yet.")}
              tone="info"
            />
          )}
        />
      ) : null}
    </>
  );
}

export function BotAccountsPanel({
  createOpen,
  onCreateClose,
}: {
  createOpen: boolean;
  onCreateClose: () => void;
}) {
  const tx = useUiText();
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<TelegramBot | null>(null);
  const { pushToast } = useAppToast();
  const {
    data = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ["telegram-bots"],
    queryFn: telegramBotsApi.list,
  });
  const createMutation = useMutation({
    mutationFn: telegramBotsApi.create,
    onSuccess: () => {
      void invalidateTelegramAccessQueries(qc);
      onCreateClose();
      pushToast(tx("Bot connected and channel access synced."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to connect bot.")), "error"),
  });
  const checkMutation = useMutation({
    mutationFn: (id: string) => telegramBotsApi.checkRuntime(id, "PRODUCTION"),
    onSuccess: () => {
      void invalidateTelegramAccessQueries(qc);
      pushToast(tx("Bot checked and channel access synced."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to check bot.")), "error"),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => telegramBotsApi.remove(id),
    onSuccess: () => {
      void invalidateTelegramAccessQueries(qc);
      setDeleting(null);
      pushToast(tx("Bot deleted."), "success");
    },
    onError: (error: unknown) =>
      pushToast(errorMessage(error, tx("Failed to delete bot.")), "error"),
  });

  return (
    <>
      {isLoading && !data.length ? <LoadingState /> : null}
      <MasonryGrid>
        {data.map((bot) => {
          const runtime =
            bot.runtimes.find((item) => item.environment === "PRODUCTION") ??
            bot.runtimes[0];
          return (
            <EntityCard key={bot.id} title="" actions={null}>
              <div className="mb-4 flex items-center gap-3 rounded-lg border border-neutral-700 bg-slate-900/70 p-3">
                <TelegramEntityAvatar
                  kind="bot"
                  alt={runtime?.firstName || bot.label}
                  size="lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-semibold leading-none text-white">
                    {runtime?.firstName || bot.label}
                  </p>
                  <p className="mt-1 truncate text-sm text-slate-300">
                    {runtime?.username
                      ? `@${runtime.username}`
                      : runtime?.botTokenMasked || tx("No runtime")}
                  </p>
                </div>
                <IconButton kind="delete" onClick={() => setDeleting(bot)} />
              </div>
              <div className="space-y-1 text-sm">
                <p>{tx("Token: {value}", { value: runtime?.botTokenMasked || "-" })}</p>
                <p>
                  {tx("Last Check: {value}", { value: runtime?.lastCheckedAt ? formatDateTime(runtime.lastCheckedAt) : "-" })}
                </p>
              </div>
              <div className="mt-3">
                <Button
                  variant="secondary"
                  onClick={() => checkMutation.mutate(bot.id)}
                >
                  {tx("Check")}
                </Button>
              </div>
              <TelegramSourceChannelAccessList
                sourceId={bot.id}
                sourceType="BOT"
                queryFn={() => telegramBotsApi.channels(bot.id)}
              />
            </EntityCard>
          );
        })}
      </MasonryGrid>
      {!isLoading && !error && !data.length ? (
        <EmptyState text={tx("No bots")} />
      ) : null}
      <CreateBotModal
        open={createOpen}
        onClose={onCreateClose}
        pending={createMutation.isPending}
        onSubmit={(values) => createMutation.mutate(values)}
      />
      <ConfirmDeleteModal
        open={!!deleting}
        entityName={deleting?.label || ""}
        description={tx("This removes the bot token from this workspace.")}
        onClose={() => setDeleting(null)}
        autoCloseOnConfirm={false}
        pending={deleteMutation.isPending}
        onConfirm={() =>
          deleting ? deleteMutation.mutateAsync(deleting.id) : undefined
        }
        label={tx("Delete")}
      />
    </>
  );
}

function accountDisplayName(account: TelegramUserAccount) {
  const username = String(account.username || "").replace("@", "");
  const fullName = [account.firstName, account.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  return username ? `@${username}` : fullName || account.label;
}

function CreateMtprotoModal({
  open,
  onClose,
  onSubmit,
  pending = false,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: { phone: string }) => void;
  pending?: boolean;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ phone: string }>();
  const formId = useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx("Connect Telegram account")}
      loading={pending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {tx("Save")}
          </Button>
        </div>
      }
    >
      <form id={formId} className="space-y-3" onSubmit={handleSubmit(onSubmit)}>
        <FormField
          label={tx("Phone")}
          required
          error={errors.phone ? tx("Required field") : undefined}
        >
          <Input
            placeholder="+15551234567"
            {...register("phone", { required: true })}
          />
        </FormField>
      </form>
    </Modal>
  );
}

function CreateBotModal({
  open,
  onClose,
  onSubmit,
  pending = false,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: { botToken: string }) => void;
  pending?: boolean;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ botToken: string }>();
  const formId = useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx("Connect Telegram bot")}
      loading={pending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {tx("Connect")}
          </Button>
        </div>
      }
    >
      <form id={formId} className="space-y-3" onSubmit={handleSubmit(onSubmit)}>
        <FormField
          label={tx("Bot token")}
          required
          error={errors.botToken ? tx("Required field") : undefined}
        >
          <Input
            type="password"
            autoComplete="off"
            placeholder={tx("123456:ABC...")}
            {...register("botToken", { required: true })}
          />
        </FormField>
      </form>
    </Modal>
  );
}
