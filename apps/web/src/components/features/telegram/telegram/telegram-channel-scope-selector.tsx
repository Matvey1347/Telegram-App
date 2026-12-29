"use client";

import { useUiText } from "@/i18n/ui-text";
import type { ResolvedEmoji } from "@/lib/api";
import { CustomSelect, MultiSelect } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StepField } from "@/components/ui/v2/step-parts";

export type TelegramChannelScopeMode = "network" | "channels";

type ScopeChannel = {
  id: string;
  title: string;
  username?: string | null;
  photoUrl?: string | null;
};

type ScopeNetwork = {
  id: string;
  name: string;
  iconPresentation?: ResolvedEmoji | null;
  channels: Array<{ id: string }>;
};

export function resolveTelegramChannelScopeIds({
  mode,
  selectedNetworkId,
  selectedChannelIds,
  networks,
}: {
  mode: TelegramChannelScopeMode;
  selectedNetworkId: string;
  selectedChannelIds: string[];
  networks: ScopeNetwork[];
}) {
  if (mode === "channels") return [...new Set(selectedChannelIds)];
  if (!selectedNetworkId) return [];
  return [
    ...new Set(
      networks
        .find((network) => network.id === selectedNetworkId)
        ?.channels.map((channel) => channel.id) ?? [],
    ),
  ];
}

export function TelegramChannelScopeModeToggle({
  mode,
  onChange,
  ariaLabel = "Channel source",
  networkLabel = "Network",
  channelsLabel = "Channels",
  disabled = false,
}: {
  mode: TelegramChannelScopeMode;
  onChange: (mode: TelegramChannelScopeMode) => void;
  ariaLabel?: string;
  networkLabel?: string;
  channelsLabel?: string;
  disabled?: boolean;
}) {
  const tx = useUiText();
  return (
    <SegmentedControl
      value={mode}
      onChange={onChange}
      ariaLabel={tx(ariaLabel)}
      disabled={disabled}
      options={[
        { value: "network", label: tx(networkLabel) },
        { value: "channels", label: tx(channelsLabel) },
      ]}
    />
  );
}

export function TelegramChannelScopeSelector({
  mode,
  selectedNetworkId,
  selectedChannelIds,
  networks,
  channels,
  onModeChange,
  onNetworkChange,
  onChannelsChange,
  label = "Channel source",
  channelsPlaceholder = "Choose channels",
  channelsPlaceholderClassName,
  networkLabel = "Network",
  channelsLabel = "Channels",
  networkPlaceholder = "Choose network",
  modeAriaLabel,
  floatingLabel = false,
  disabled = false,
}: {
  mode: TelegramChannelScopeMode;
  selectedNetworkId: string;
  selectedChannelIds: string[];
  networks: ScopeNetwork[];
  channels: ScopeChannel[];
  onModeChange: (mode: TelegramChannelScopeMode) => void;
  onNetworkChange: (networkId: string) => void;
  onChannelsChange: (channelIds: string[]) => void;
  label?: string;
  channelsPlaceholder?: string;
  channelsPlaceholderClassName?: string;
  networkLabel?: string;
  channelsLabel?: string;
  networkPlaceholder?: string;
  modeAriaLabel?: string;
  floatingLabel?: boolean;
  disabled?: boolean;
}) {
  const tx = useUiText();
  const selectedNames = mode === "network"
    ? networks.filter((network) => network.id === selectedNetworkId).map((network) => network.name)
    : channels.filter((channel) => selectedChannelIds.includes(channel.id)).map((channel) => channel.title);
  const fieldAriaLabel = floatingLabel ? [tx(label), selectedNames.join(", ")].filter(Boolean).join(": ") : undefined;
  const field = <div className={floatingLabel ? "min-w-0" : "[&>div>button]:h-[42px] [&>div>button]:min-h-0"}>
        {mode === "network" ? (
          <CustomSelect
            disabled={disabled}
            ariaLabel={fieldAriaLabel}
            value={selectedNetworkId}
            onChange={onNetworkChange}
            placeholder={tx(networkPlaceholder)}
            options={networks.map((network) => ({
              value: network.id,
              label: network.name,
              iconUrl:
                network.iconPresentation?.type === "image"
                  ? network.iconPresentation.url
                  : undefined,
              iconEmoji:
                network.iconPresentation?.type === "unicode"
                  ? network.iconPresentation.value
                  : undefined,
              iconFallback: network.name,
            }))}
          />
        ) : (
          <MultiSelect
            disabled={disabled}
            ariaLabel={fieldAriaLabel}
            compactSelectedAfter={1}
            value={selectedChannelIds}
            onChange={onChannelsChange}
            placeholder={tx(channelsPlaceholder)}
            placeholderClassName={channelsPlaceholderClassName}
            options={channels.map((channel) => ({
              value: channel.id,
              label: channel.username
                ? `${channel.title} (@${channel.username})`
                : channel.title,
              selectedLabel: channel.title,
              iconUrl: channel.photoUrl || undefined,
              iconFallback: channel.title,
            }))}
          />
        )}
      </div>;
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        {!floatingLabel && <span className="text-sm text-neutral-300">{tx(label)}</span>}
        <TelegramChannelScopeModeToggle
          mode={mode}
          onChange={onModeChange}
          ariaLabel={modeAriaLabel}
          networkLabel={networkLabel}
          channelsLabel={channelsLabel}
          disabled={disabled}
        />
      </div>
      {floatingLabel ? <StepField label={tx(label)} plain>{field}</StepField> : field}
    </div>
  );
}
