"use client";

import { useState } from "react";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import {
  Button,
  CustomSelect,
  ErrorState,
  LoadingState,
  Modal,
  MultiSelect,
} from "@/components/ui/primitives";
import {
  AdSaleScopeModeToggle,
  type AdSaleScopeMode,
} from "./ad-sale-placement-scope";
import { useUiText } from "@/i18n/ui-text";

export function AdSalesInventoryModal({
  open,
  loading,
  error,
  selectionMode,
  selectedNetworkId,
  selectedChannelIds,
  networks,
  channels,
  onClose,
  onSelectionModeChange,
  onNetworkChange,
  onChannelsChange,
  maxSelectedChannels,
}: {
  open: boolean;
  loading: boolean;
  error: unknown;
  selectionMode: AdSaleScopeMode;
  selectedNetworkId: string;
  selectedChannelIds: string[];
  networks: TelegramChannelNetwork[];
  channels: TelegramChannel[];
  onClose: () => void;
  onSelectionModeChange: (mode: AdSaleScopeMode) => void;
  onNetworkChange: (networkId: string) => void;
  onChannelsChange: (channelIds: string[]) => void;
  maxSelectedChannels?: number;
}) {
  const tx = useUiText();
  const [selectionLimitError, setSelectionLimitError] = useState(false);
  const allNetwork = networks.find((network) => network.systemKey === "ALL");
  const networkOptions = [
    ...(allNetwork
      ? [allNetwork]
      : [
          {
            id: "",
            name: "All",
            systemKey: "ALL" as const,
            iconPresentation: { type: "unicode" as const, value: "🌐" },
          },
        ]),
    ...networks.filter((network) => network.systemKey !== "ALL"),
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx("Inventory")}
      size="md"
      allowOverflow
    >
      <div className="space-y-5 pt-1">
        <p className="text-sm text-neutral-400">
          {tx("Choose which channels or network to use for inventory, slots, and analytics.")}
        </p>

        {loading && !channels.length && !networks.length ? (
          <LoadingState text={tx("Loading inventory…")} />
        ) : error ? (
          <ErrorState text={tx("Could not load inventory options.")} />
        ) : (
          <div className="space-y-3">
            <AdSaleScopeModeToggle
              mode={selectionMode}
              onChange={onSelectionModeChange}
            />
            <div className="min-h-[42px]">
              {selectionMode === "network" ? (
                <CustomSelect
                  value={selectedNetworkId || allNetwork?.id || ""}
                  onChange={(networkId) => {
                    const count = networks.find((network) => network.id === networkId)?.channels.length ?? 0;
                    if (maxSelectedChannels && count > maxSelectedChannels) {
                      setSelectionLimitError(true);
                      return;
                    }
                    setSelectionLimitError(false);
                    onNetworkChange(networkId);
                  }}
                  placeholder={tx("All networks")}
                  dropdownClassName="z-[70]"
                  options={networkOptions.map((network) => ({
                    value: network.id,
                    label: network.systemKey === "ALL" ? "All" : network.name,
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
                  compactSelectedAfter={1}
                  value={selectedChannelIds}
                  onChange={(channelIds) => {
                    if (maxSelectedChannels && channelIds.length > maxSelectedChannels) {
                      setSelectionLimitError(true);
                      return;
                    }
                    setSelectionLimitError(false);
                    onChannelsChange(channelIds);
                  }}
                  placeholder={tx("Choose channels")}
                  allSelectedLabel={tx("All channels")}
                  className="z-[60]"
                  options={channels.map((channel) => ({
                    value: channel.id,
                    label: channel.title,
                    selectedLabel: channel.title,
                    iconUrl: channel.photoUrl,
                    iconFallback: channel.title,
                  }))}
                />
              )}
            </div>
            {maxSelectedChannels ? (
              <p className={`text-xs ${selectionLimitError ? "text-amber-300" : "text-neutral-500"}`}>
                {tx("Analytics supports up to")}{" "}{maxSelectedChannels}{" "}{tx("channels. Remove a channel before selecting another.")}
              </p>
            ) : null}
          </div>
        )}

        <div className="flex justify-end border-t border-neutral-800 pt-4">
          <Button onClick={onClose}>{tx("Done")}</Button>
        </div>
      </div>
    </Modal>
  );
}
