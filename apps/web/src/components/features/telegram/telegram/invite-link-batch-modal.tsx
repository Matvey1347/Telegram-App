"use client";

import { useState } from "react";
import type { TelegramChannel } from "@/lib/api";
import { Button, FormError, FormField, Input, Modal, MultiSelect, ToggleRow } from "@/components/ui/primitives";
import { InviteLinkOperationHistory } from "./invite-link-operation-history";
import { useInviteLinkOperation } from "./use-invite-link-operation";

const MAX_BATCH_CHANNELS = 100;

export function InviteLinkBatchModal({
  channels,
  onClose,
}: {
  channels: TelegramChannel[];
  onClose: () => void;
}) {
  const operation = useInviteLinkOperation(null, true);
  return (
    <Modal open onClose={onClose} title="Create invite links" size="md">
      <InviteLinkBatchForm key={operation.scopeKey} channels={channels} operation={operation} onClose={onClose} />
    </Modal>
  );
}

function InviteLinkBatchForm({ channels, operation, onClose }: {
  channels: TelegramChannel[];
  operation: ReturnType<typeof useInviteLinkOperation>;
  onClose: () => void;
}) {
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [requestNeeded, setRequestNeeded] = useState(true);
  const channelTitle = (id: string) => channels.find((channel) => channel.id === id)?.title;
  const options = channels.filter(({ isActive, archivedAt }) => isActive && !archivedAt).map(({ id, title, presentationIconPresentation }) => ({
    value: id,
    label: title,
    iconPresentation: presentationIconPresentation ?? undefined,
    iconFallback: title,
  }));
  const selectedIds = channelIds.filter((id) => options.some(({ value }) => value === id));
  const matchingUnknown = operation.operations.some(({ items }) => items.some((item) =>
    item.status === "UNKNOWN" && item.title === title.trim() && selectedIds.includes(item.channelId)));
  const operationUnavailable = !operation.ready || operation.loading || operation.refreshingHistory || operation.readError || operation.busy || operation.anyActive;
  const canSubmit = !operationUnavailable && selectedIds.length > 0 && selectedIds.length <= MAX_BATCH_CHANNELS && title.trim() && !matchingUnknown;

  function submit() {
    if (!canSubmit) return;
    const items = selectedIds.map((channelId) => ({ channelId, title: title.trim(), requestNeeded }));
    void operation.admit(items).catch(() => undefined);
  }

  return (
    <div className="space-y-4">
      <FormField label="Channels" required>
        <MultiSelect
          value={selectedIds}
          options={options}
          onChange={setChannelIds}
          ariaLabel="Select channels for invite links"
          placeholder="Select channels"
          disabled={operation.busy}
        />
      </FormField>
      {selectedIds.length > MAX_BATCH_CHANNELS ? <FormError message="Select at most 100 channels." /> : null}
      <FormField label="Link name" required>
        <Input aria-label="Link name" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={32} disabled={operation.busy} />
      </FormField>
      <ToggleRow checked={requestNeeded} onChange={setRequestNeeded} disabled={operation.busy} label="Request admin approval" />
      {matchingUnknown ? <FormError message="Verify the earlier link with this name before submitting another request for the same channel." /> : null}
      {operation.actionError ? (
        <FormError message={operation.commandExpired ? "The unaccepted command expired. Refresh the operation history before submitting again." : "Could not confirm the request. Refresh history or retry the exact same selection and settings."} />
      ) : null}
      <InviteLinkOperationHistory
        operations={operation.operations}
        selected={operation.operation}
        channelTitle={channelTitle}
        select={operation.select}
        cancel={operation.cancel}
        retry={operation.retry}
        refresh={operation.refresh}
        busy={operation.busy}
        readError={operation.readError}
        loading={operation.loading || operation.refreshingHistory}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
        <Button type="button" onClick={submit} disabled={!canSubmit}>
          {operation.busy ? "Sending request…" : "Create links"}
        </Button>
      </div>
    </div>
  );
}
