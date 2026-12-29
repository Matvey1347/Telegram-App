"use client";
import { presentationOptionIcon } from "@/components/ui/option-icon";
import { useLeadText } from "./lead-copy";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useModalAction } from "@/hooks/use-modal-action";
import type { LeadSourceView } from "@telegram-system/shared";
import {
  Button,
  FormField,
  Input,
  Modal,
  Select,
} from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import {
  leadKeys,
  patchLeadEntity,
  leadQueryPolicy,
} from "@/lib/features/growth/lead-discovery-query";
import { useUiText } from "@/i18n/ui-text";
export function LeadSourceSettings({
  source,
  onClose,
}: {
  source: LeadSourceView;
  onClose: () => void;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const client = useQueryClient();
  const [reference, setReference] = useState(source.processingReference);
  const [account, setAccount] = useState(source.accountId ?? "");
  const accounts = useQuery({
    queryKey: leadKeys.accounts(source.workspaceId),
    queryFn: leadDiscoveryApi.accounts,
    enabled:
      source.type === "TELEGRAM_CHANNEL" && source.monitoringState !== "ACTIVE",
    ...leadQueryPolicy,
  });
  const [own, setOwn] = useState(source.allowOwnChannel);
  const action = useModalAction();
  const referenceValid = /^(policy|consent):[A-Za-z0-9_.-]{1,80}$/.test(
    reference.trim(),
  );
  const submit = async () => {
    const result = await action.run(
      async () => {
        const updated = await leadDiscoveryApi.updateSource(source.id, {
          processingReference: reference.trim(),
          allowOwnChannel: own,
          ...(account ? { accountId: account } : {}),
        });
        await patchLeadEntity(
          client,
          leadKeys.sourcesRoot(source.workspaceId),
          updated,
        );
      },
      {
        successMessage: t(tx("Source settings saved.")),
        errorMessage: t(tx("Source settings could not be saved.")),
      },
    );
    if (result.status === "success") onClose();
  };
  return (
    <Modal
      open
      title={t(tx("Source processing settings"))}
      onClose={onClose}
      loading={action.pending}
      footer={
        <Button
          className="max-w-full !whitespace-normal"
          disabled={!referenceValid}
          loading={action.pending}
          onClick={() => void submit()}
        >
          {t(tx("Save source settings"))}
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-neutral-400">
          {t(
            "A reference does not create a grant. Deployment-reviewed source/workspace/account permissions and expiry remain authoritative.",
          )}
        </p>
        <FormField label={t(tx("Approved processing reference"))}>
          <Input
            aria-label={tx("Source processing reference")}
            value={reference}
            maxLength={90}
            onChange={(e) => setReference(e.target.value)}
          />
        </FormField>
        {source.type === "TELEGRAM_CHANNEL" ? (
          <FormField label={tx("Existing live account")}>
            <Select
              aria-label={tx("Source account")}
              value={account}
              disabled={source.monitoringState === "ACTIVE"}
              onChange={(e) => setAccount(e.target.value)}
            >
              <option value="">{tx("No account selected")}</option>
              {account && !accounts.data?.some((v) => v.id === account) ? (
                <option
                  value={account}
                  {...presentationOptionIcon(tx("Current account"))}
                >
                  {tx("Current account")}
                </option>
              ) : null}
              {accounts.data?.map((v) => (
                <option
                  key={v.id}
                  value={v.id}
                  disabled={!v.live}
                  {...presentationOptionIcon(v.label)}
                >
                  {v.label}
                  {v.live ? "" : tx(" · not live")}
                </option>
              ))}
            </Select>
            <p className="mt-2 text-xs text-neutral-400">
              {tx("Pause the source before changing its account. Validate access again before enabling monitoring.")}
            </p>
          </FormField>
        ) : null}
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={own}
            onChange={(e) => setOwn(e.target.checked)}
          />
          {t("I deliberately allow this own channel for an approved use case")}
        </label>
      </div>
    </Modal>
  );
}
