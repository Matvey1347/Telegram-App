"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { TelegramChannelSelectOption } from "@/lib/api";
import {
  Button,
  FormField,
  Input,
  Modal,
  MultiSelect,
  ToggleRow,
  Textarea,
} from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

type NetworkFormPayload = {
  name: string;
  description?: string | null;
  telegramChannelIds: string[];
};

export function TelegramNetworkFormModal({
  network,
  channels,
  isSubmitting,
  onClose,
  onSubmit,
  onDefaultChange,
  pendingDefault,
}: {
  network: {
    name: string;
    description?: string | null;
    channels: { id: string; title?: string }[];
    isDefaultForVp?: boolean;
    isDefaultForLeads?: boolean;
  } | null;
  channels: TelegramChannelSelectOption[];
  isSubmitting: boolean;
  onClose: () => void;
  onDefaultChange?: (field: "isDefaultForVp" | "isDefaultForLeads", value: boolean) => void;
  pendingDefault?: "isDefaultForVp" | "isDefaultForLeads";
  onSubmit: (payload: NetworkFormPayload) => void;
}) {
  const tx = useUiText();
  const [name, setName] = useState(network?.name || "");
  const [description, setDescription] = useState(network?.description || "");
  const [selectedIds, setSelectedIds] = useState<string[]>(
    network?.channels.map((channel) => channel.id) || [],
  );
  const [error, setError] = useState("");
  const submit = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(tx("Name is required."));
      return;
    }
    if (selectedIds.length < 2) {
      setError(tx("Network must contain at least 2 channels."));
      return;
    }
    onSubmit({
      name: trimmedName,
      description: description.trim() || null,
      telegramChannelIds: selectedIds,
    });
  };

  return (
    <Modal open onClose={onClose} title={tx("Edit network")} loading={isSubmitting && !pendingDefault}>
      <div className="space-y-4">
        {network && onDefaultChange ? ([
          ["isDefaultForVp", tx("Default network for mutual promotions")],
          ["isDefaultForLeads", tx("Default network for lead deals")],
        ] as const).map(([field, label]) => typeof network[field] === "boolean" ? (
          <div className="relative" key={field}>
            <ToggleRow label={label} checked={Boolean(network[field])} disabled={isSubmitting} onChange={(value) => onDefaultChange(field, value)} />
            {isSubmitting && pendingDefault === field ? <LoaderCircle aria-label={tx("Loading…")} className="absolute right-20 top-6 animate-spin text-blue-400" size={16} /> : null}
          </div>
        ) : null) : null}
        <FormField label={tx("Name")} required>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField label={tx("Description")}>
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </FormField>
        <div>
          <p className="mb-2 text-sm font-medium text-slate-200">{tx("Channels")}</p>
          <MultiSelect
            ariaLabel={tx("Channels")}
            value={selectedIds}
            onChange={setSelectedIds}
            options={[
              ...channels.map((channel) => ({ value: channel.id, label: channel.title, iconUrl: channel.photoUrl || undefined })),
              ...(network?.channels ?? []).filter((channel) => !channels.some(({ id }) => id === channel.id)).map((channel) => ({ value: channel.id, label: channel.title || channel.id, iconUrl: undefined })),
            ]}
            placeholder={tx("Select channels")}
            searchPlaceholder={tx("Search channels...")}
          />
          {error ? <p className="mt-2 text-sm text-rose-300">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="button" loading={isSubmitting && !pendingDefault} disabled={isSubmitting} onClick={submit}>
            {tx("Save")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
