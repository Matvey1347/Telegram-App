"use client";

import { useUiText } from "@/i18n/ui-text";
import { useEffect, useState } from "react";
import { TelegramNetworkCards } from "@/components/features/telegram/telegram/telegram-overview-cards";
import {
  type CurrencySettings,
  type ExchangeRate,
  type TelegramChannel,
  type TelegramChannelNetwork,
} from "@/lib/api";
import {
  ErrorState,
  Button,
  EmptyState,
  FormField,
  Input,
  LoadingState,
  Modal,
  MultiSelect,
  Textarea,
  ToggleRow,
} from "@/components/ui/primitives";
import dynamic from "next/dynamic";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { StepField } from "@/components/ui/v2/step-parts";

const IconPicker = dynamic(
  () =>
    import("@/components/icons/icon-picker").then(
      (module) => module.IconPicker,
    ),
  { loading: () => null },
);

export function TelegramNetworksSection({
  networks,
  loading,
  error,
  moneySettings,
  rates,
  onEdit,
  onDelete,
}: {
  networks: TelegramChannelNetwork[];
  loading: boolean;
  error: unknown;
  moneySettings?: CurrencySettings | null;
  rates?: ExchangeRate[];
  onEdit: (network: TelegramChannelNetwork) => void;
  onDelete: (network: TelegramChannelNetwork) => void;
}) {
  const tx = useUiText();
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState text={tx("Failed to load networks.")} />
      ) : null}
      {!loading && !error && !networks.length ? (
        <EmptyState text={tx("No channel networks yet.")} />
      ) : null}
      {networks.length ? (
        <TelegramNetworkCards
          networks={networks}
          moneySettings={moneySettings}
          rates={rates}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ) : null}
    </>
  );
}

export function NetworkFormModal({
  open,
  network,
  channels,
  isSubmitting,
  onClose,
  onSubmit,
  onDefaultChange,
  pendingDefault,
  v2 = false,
}: {
  open: boolean;
  network: TelegramChannelNetwork | null;
  channels: TelegramChannel[];
  isSubmitting: boolean;
  onClose: () => void;
  onDefaultChange?: (field: "isDefaultForVp" | "isDefaultForLeads", value: boolean) => void;
  pendingDefault?: "isDefaultForVp" | "isDefaultForLeads";
  v2?: boolean;
  onSubmit: (payload: {
    name?: string;
    description?: string | null;
    iconId?: string | null;
    telegramChannelIds?: string[];
    excludedTelegramChannelIds?: string[];
  }) => void;
}) {
  const tx = useUiText();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [iconId, setIconId] = useState<string | null>(null);
  const [iconPending, setIconPending] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState(false);

  useEffect(() => {
    if (!open) return;
    // Opening the modal hydrates its editable draft.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(network?.name || "");
    setDescription(network?.description || "");
    setIconId(network?.iconId || null);
    setIconPending(false);
    setSelectedIds(
      network?.isSystem
        ? network.excludedTelegramChannelIds || []
        : network?.channels.map((channel) => channel.id) || [],
    );
    setError("");
    setNameError(false);
  }, [network?.id, open]);

  const submit = () => {
    if (iconPending || isSubmitting) return;
    if (network?.isSystem) {
      onSubmit({
        excludedTelegramChannelIds: selectedIds,
      });
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      setNameError(true);
      setError(tx("Name is required."));
      return;
    }
    setNameError(false);
    if (selectedIds.length < 2) {
      setError(tx("Network must contain at least 2 channels."));
      return;
    }
    onSubmit({
      name: trimmedName,
      description: description.trim() || null,
      iconId,
      telegramChannelIds: selectedIds,
    });
  };

  const channelsLabel = network?.isSystem ? tx("Channels excluded from All") : tx("Channels");
  const channelsSelect = <MultiSelect
    ariaLabel={channelsLabel}
    compactSelectedAfter={1}
    value={selectedIds}
    onChange={setSelectedIds}
    options={[
      ...channels.map((channel) => ({ value: channel.id, label: channel.title, iconUrl: channel.photoUrl || undefined, iconFallback: channel.title.slice(0, 1).toUpperCase() })),
      ...(network?.isSystem ? [] : network?.channels ?? [])
        .filter((channel) => !channels.some(({ id }) => id === channel.id))
        .map((channel) => ({ value: channel.id, label: channel.title, iconUrl: channel.photoUrl || undefined, iconFallback: channel.title.slice(0, 1).toUpperCase() })),
    ]}
    placeholder={network?.isSystem ? tx("No channels excluded") : tx("Select channels")}
    searchPlaceholder={tx("Search channels...")}
  />;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        network?.isSystem
          ? tx("Configure All network")
          : network
            ? tx("Edit network")
            : tx("Create network")
      }
      loading={isSubmitting && !pendingDefault}
    >
      <div className="space-y-4">
        {network?.canEdit && onDefaultChange ? ([
          ["isDefaultForVp", tx("Default network for mutual promotions")],
          ["isDefaultForLeads", tx("Default network for lead deals")],
        ] as const).map(([field, label]) => typeof network[field] === "boolean" ? (
          <ToggleRow key={field} compact label={label} checked={Boolean(network[field])}
            disabled={isSubmitting} loading={isSubmitting && pendingDefault === field}
            onChange={(value) => onDefaultChange(field, value)} />
        ) : null) : null}
        {!network?.isSystem ? (
          <>
            {v2 ? <IconNameField
              label={tx("Name")}
              error={nameError ? error : undefined}
              picker={{ iconId, icon: iconId === network?.iconId ? network?.iconPresentation : null, onChange: setIconId, onPendingChange: setIconPending, disabled: iconPending, allowImages: false, ariaLabel: tx("Choose network emoji") }}
              input={{ value: name, required: true, onChange: (event) => setName(event.target.value) }}
            /> : <>
            <FormField label={tx("Emoji")}>
              <IconPicker
                iconId={iconId}
                icon={network?.iconPresentation}
                onChange={setIconId}
                allowImages={false}
                buttonLabel={tx("Choose network emoji")}
              />
            </FormField>
            <FormField label={tx("Name")} required>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            </>}
            <FormField label={tx("Description")}>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </FormField>
          </>
        ) : (
          <p className="text-sm text-neutral-400">
            {tx("Select test or internal channels that must not be included in the All network or its aggregated analytics.")}
          </p>
        )}
        <div>
          {v2 ? <StepField label={channelsLabel} plain>{channelsSelect}</StepField> : <>
            <p className="mb-2 text-sm font-medium text-slate-200">{channelsLabel}</p>
            {channelsSelect}
          </>}
          {error && (!v2 || !nameError) ? <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="button" loading={isSubmitting && !pendingDefault} disabled={isSubmitting || iconPending} onClick={submit}>
            {tx("Save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
