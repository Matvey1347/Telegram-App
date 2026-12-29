"use client";

import {
  Children,
  isValidElement,
  useState,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { Archive, RotateCcw, Settings, Trash2 } from "lucide-react";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
  TelegramCardMenuLink,
} from "./telegram-card-actions-menu";
import { ChannelSetupButton } from "./channel-setup-button";
import { ChannelSettingsModal } from "./channel-settings-modal";
import { getOverallChannelSettingsCompletion } from "./channel-settings-completion";
import { useUiText } from "@/i18n/ui-text";

export function ChannelMenuAction({
  label,
  icon,
  onClick,
  danger = false,
}: {
  label: string;
  icon: ReactNode;
  onClick: MouseEventHandler<HTMLButtonElement>;
  danger?: boolean;
}) {
  return (
    <TelegramCardMenuAction
      label={label}
      icon={icon}
      onClick={onClick}
      danger={danger}
    />
  );
}

export function ChannelMenuLink({
  label,
  href,
  icon,
}: {
  label: string;
  href: string;
  icon: ReactNode;
}) {
  return <TelegramCardMenuLink label={label} href={href} icon={icon} />;
}

export function ChannelActionsMenu({
  channel,
  currencySettings,
  archived,
  canArchive,
  canConfigure = true,
  onArchive,
  onRestore,
  onDelete,
  children,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  archived: boolean;
  canArchive: boolean;
  /** Channel settings are write-only: hidden without channels.editAny. */
  canConfigure?: boolean;
  /** Omitted handlers hide the action (member lacks the permission). */
  onArchive?: () => void;
  onRestore?: () => void;
  onDelete?: () => void;
  children: ReactNode;
}) {
  const tx = useUiText();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menuChildren = Children.toArray(children);
  const postsIndex = menuChildren.findIndex(
    (child) =>
      isValidElement<{ label?: string }>(child) &&
      child.props.label === tx("Posts"),
  );
  const editEconomicsIndex =
    postsIndex >= 0 ? postsIndex + 1 : menuChildren.length;
  const setupPercent = getOverallChannelSettingsCompletion(channel, {
    includeBot: canArchive,
  }).percent;
  const setupLabel = tx("Channel setup {percent}%. Open settings", { percent: setupPercent });
  const lifecycleAction = archived ? (
    onRestore ? (
      <ChannelMenuAction
        label={tx("Restore channel")}
        icon={<RotateCcw size={17} />}
        onClick={onRestore}
      />
    ) : null
  ) : canArchive && onArchive ? (
    <ChannelMenuAction
      label={tx("Archive channel")}
      icon={<Archive size={17} />}
      onClick={onArchive}
    />
  ) : null;

  return (
    <>
      <div className="flex items-center gap-1">
        <ChannelSetupButton
          percent={setupPercent}
          label={canConfigure ? setupLabel : tx("Channel setup {percent}%", { percent: setupPercent })}
          onClick={canConfigure ? () => setSettingsOpen(true) : undefined}
        />
        <TelegramCardActionsMenu label={tx("Actions for {title}", { title: channel.title })}>
          {menuChildren.slice(0, editEconomicsIndex)}
          {canConfigure ? (
            <ChannelMenuAction
              label={tx("Settings")}
              icon={<Settings size={17} />}
              onClick={() => setSettingsOpen(true)}
            />
          ) : null}
          {menuChildren.slice(editEconomicsIndex)}
          {lifecycleAction || onDelete ? (
            <div className="my-1 border-t border-neutral-800" />
          ) : null}
          {lifecycleAction}
          {onDelete ? (
            <ChannelMenuAction
              label={tx("Delete channel")}
              icon={<Trash2 size={17} />}
              onClick={onDelete}
              danger
            />
          ) : null}
        </TelegramCardActionsMenu>
      </div>
      {settingsOpen ? (
        <ChannelSettingsModal
          channel={channel}
          currencySettings={currencySettings}
          canManageBot={canArchive}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}
    </>
  );
}
