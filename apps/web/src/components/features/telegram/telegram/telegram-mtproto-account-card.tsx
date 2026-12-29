"use client";

import { formatDateTime } from "@/lib/date-format";

import { useState, type ReactNode } from "react";
import {
  Link2,
  QrCode,
  RefreshCw,
  Settings2,
  Share2,
  Trash2,
} from "lucide-react";
import { publicWebEnvironment } from "@/config/public-env";
import type { TelegramUserAccount } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { ChannelPreview } from "./channel-preview";
import { requiresTelegramSessionRefresh } from "./telegram-account-session-recovery";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
} from "./telegram-card-actions-menu";
import { TelegramCrmAccountCapabilitiesModal } from "./telegram-crm-account-capabilities";
import { useWindowText } from "./use-window-text";
import { useUiText } from "@/i18n/ui-text";

/** What the server says about an account without a session; shown in the interface language. */
const NOT_CONNECTED = "Account is not connected yet";

function displayName(account: TelegramUserAccount) {
  const username = String(account.username || "").replace(/^@/, "");
  return username ? `@${username}` : account.label;
}

export function TelegramMtprotoAccountCard({
  account,
  canManage,
  isStartingLogin,
  onStartLogin,
  onRefreshQr,
  onEnterCode,
  onPassword,
  onSynchronize,
  onSync,
  onDelete,
  children,
}: {
  account: TelegramUserAccount;
  canManage: boolean;
  isStartingLogin: boolean;
  onStartLogin: () => void;
  onRefreshQr: () => void;
  onEnterCode: () => void;
  onPassword: () => void;
  onSynchronize: () => void;
  onSync: () => void;
  onDelete: () => void;
  children?: ReactNode;
}) {
  const tx = useUiText();
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const { say } = useWindowText();
  const phone = say("channelWindows.accountPhone", {
    phone: account.phoneMasked || "-",
  });
  const sessionRefreshRequired = requiresTelegramSessionRefresh(account);
  // A connected account needs no login, so the closed server is not its problem.
  const loginClosed =
    account.status !== "connected" && Boolean(account.loginClosedReason);
  const localConnect = account.localStandLogin && !sessionRefreshRequired &&
    (account.status === "disabled" || account.status === "pending" || account.status === "error");
  const fullName = [account.firstName, account.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();

  return (
    <>
      <article className="rounded-xl border border-neutral-800/80 bg-neutral-900/55 p-4 text-sm text-neutral-300">
        <ChannelPreview
          channel={{ title: displayName(account), photoUrl: account.photoUrl }}
          avatarKind="mtproto"
          subtitle={fullName || phone}
          badges={<AccountCapabilityBadges account={account} />}
          rightAction={
            canManage ? (
              <TelegramCardActionsMenu
                label={tx("Actions for {account}", { account: displayName(account) })}
              >
                <TelegramCardMenuAction
                  label={tx("Synchronize account")}
                  icon={<RefreshCw size={17} />}
                  onClick={onSynchronize}
                />
                <TelegramCardMenuAction
                  label={tx("Sync channels")}
                  icon={<RefreshCw size={17} />}
                  onClick={onSync}
                />
                <TelegramCardMenuAction
                  label={tx("Settings")}
                  icon={<Settings2 size={17} />}
                  onClick={() => setCapabilitiesOpen(true)}
                />
                {publicWebEnvironment.isDevelopment &&
                publicWebEnvironment.databaseEnvironment === "local" &&
                account.crmSyncEnabled &&
                account.status === "connected" &&
                !sessionRefreshRequired ? (
                  <TelegramCardMenuAction
                    label={tx("Refresh the local session by QR")}
                    icon={<QrCode size={17} />}
                    onClick={onRefreshQr}
                  />
                ) : null}
                <TelegramCardMenuAction
                  danger
                  label={tx("Delete account")}
                  icon={<Trash2 size={17} />}
                  onClick={onDelete}
                />
              </TelegramCardActionsMenu>
            ) : null
          }
          className="!mb-0 !border-0 !bg-transparent !p-0"
        />

        {account.status !== "connected" ? (
          <div className="mb-1 mt-3 flex items-center gap-2 text-xs uppercase tracking-wide text-amber-300">
            {say("channelWindows.accountStatus", {
              status: say(localConnect ? "channelWindows.accountStatus.notConnected" : `channelWindows.accountStatus.${account.status}`),
            })}
          </div>
        ) : null}
        <div className="mt-3 space-y-1 text-sm">
          <p>{phone}</p>
          <p>
            {say("channelWindows.accountLastCheck", {
              date: account.lastCheckedAt
                ? formatDateTime(account.lastCheckedAt)
                : "-",
            })}
          </p>
          {account.lastErrorMessage && !((loginClosed || localConnect) && account.lastErrorMessage === NOT_CONNECTED) ? (
            <p className="text-rose-300">
              {account.lastErrorMessage === NOT_CONNECTED
                ? say("channelWindows.accountNotConnected")
                : account.lastErrorMessage}
            </p>
          ) : null}
          {loginClosed ? (
            <p role="alert" className="text-amber-300">
              {say("channelWindows.accountLoginClosed")}
            </p>
          ) : null}
        </div>

        {canManage && !loginClosed ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {localConnect ? (
              <Button onClick={onRefreshQr}>{say("channelWindows.accountConnect")}</Button>
            ) : account.status === "pending" ||
            (account.status === "error" && !sessionRefreshRequired) ? (
              <>
                <Button onClick={onRefreshQr}>
                  {say("channelWindows.accountLoginQr")}
                </Button>
                {account.codeLoginUnavailable ? (
                  <p className="w-full text-xs text-neutral-400">
                    {say("channelWindows.accountQrOnly")}
                  </p>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={isStartingLogin}
                    onClick={onStartLogin}
                  >
                    {say(
                      isStartingLogin
                        ? "channelWindows.accountSending"
                        : "channelWindows.accountStartLogin",
                    )}
                  </Button>
                )}
              </>
            ) : null}
            {sessionRefreshRequired ? (
              <Button onClick={onRefreshQr}>
                {say("channelWindows.accountReconnectQr")}
              </Button>
            ) : null}
            {account.status === "needs_code" ? (
              <>
                <Button onClick={onRefreshQr}>
                  {say("channelWindows.accountLoginQr")}
                </Button>
                <Button variant="secondary" onClick={onEnterCode}>
                  {say("channelWindows.accountUseCode")}
                </Button>
              </>
            ) : null}
            {account.status === "needs_password" ? (
              <Button variant="secondary" onClick={onPassword}>
                {say("channelWindows.accountPassword")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {children}
      </article>
      <TelegramCrmAccountCapabilitiesModal
        account={account}
        open={capabilitiesOpen}
        onClose={() => setCapabilitiesOpen(false)}
      />
    </>
  );
}

function AccountCapabilityBadges({
  account,
}: {
  account: TelegramUserAccount;
}) {
  const tx = useUiText();
  return (
    <>
      {account.isPremium ? (
        <CapabilityBadge className="border-amber-500/40 bg-amber-500/15 text-amber-200">
          {tx("Premium")}
        </CapabilityBadge>
      ) : null}
      {account.mtprotoPublishingEnabled || account.isPriorityPublisher ? (
        <CapabilityBadge
          className={
            account.isPriorityPublisher
              ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
              : "border-violet-500/40 bg-violet-500/10 text-violet-200"
          }
        >
          <Share2 size={12} aria-hidden />{" "}
          {account.isPriorityPublisher ? tx("Priority publishing") : tx("Publishing")}
        </CapabilityBadge>
      ) : null}
      {account.isPreferredInviteLinkAccount ? (
        <CapabilityBadge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-200">
          <Link2 size={12} aria-hidden /> {tx("Default for invite links")}
        </CapabilityBadge>
      ) : null}
    </>
  );
}

function CapabilityBadge({
  children,
  className,
}: {
  children: ReactNode;
  className: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${className}`}
    >
      {children}
    </span>
  );
}
