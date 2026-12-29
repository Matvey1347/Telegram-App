"use client";
import { useLeadText } from "./lead-copy";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useModalAction } from "@/hooks/use-modal-action";
import type { LeadContact } from "@telegram-system/shared";
import {
  Button,
  FormField,
  Input,
  Modal,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { invalidateLeadResults } from "@/lib/features/growth/lead-discovery-query";
import { useUiText } from "@/i18n/ui-text";
export function LeadManualCandidate({
  workspace,
  observation,
  onClose,
}: {
  workspace: string;
  observation: string;
  onClose: () => void;
}) {
  const tx = useUiText();
  const t = useLeadText();
  const client = useQueryClient();
  const [title, setTitle] = useState("");
  const [contact, setContact] = useState<LeadContact>({
    type: "TELEGRAM",
    value: "",
    role: "UNKNOWN",
    evidence: "",
  });
  const action = useModalAction();
  const submit = async () => {
    const result = await action.run(
      async () => {
        await leadDiscoveryApi.createCandidate(observation, {
          title: title.trim(),
          contacts: contact.value.trim()
            ? [{ ...contact, value: contact.value.trim() }]
            : [],
        });
        await invalidateLeadResults(client, workspace);
      },
      {
        successMessage: t(tx("Candidate created.")),
        errorMessage: t(
          tx("Candidate could not be created. Confirm source eligibility, evidence approval and contact syntax."),
        ),
      },
    );
    if (result.status === "success") onClose();
  };
  const canSubmit =
    !!title.trim() && !(!!contact.value.trim() && !contact.evidence.trim());
  return (
    <Modal
      open
      title={t(tx("Create a candidate from evidence"))}
      onClose={onClose}
      loading={action.pending}
      footer={
        <Button
          className="max-w-full !whitespace-normal"
          disabled={!canSubmit}
          loading={action.pending}
          onClick={() => void submit()}
        >
          {t(tx("Create review candidate"))}
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-neutral-400">
          {t(
            tx("Manual fallback uses this approved material only. No AI call, CRM client or commercial conversation is created."),
          )}
        </p>
        <FormField label={t(tx("Advertiser / project title"))}>
          <Input
            aria-label={tx("Candidate title")}
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </FormField>
        <FormField label={t(tx("Public business contact type (optional)"))}>
          <Select
            aria-label={tx("Business contact type")}
            value={contact.type}
            onChange={(e) =>
              setContact({
                ...contact,
                type: e.target.value as LeadContact["type"],
              })
            }
          >
            {[
              "TELEGRAM",
              "INSTAGRAM",
              "WEBSITE",
              "PUBLIC_BUSINESS_CONTACT",
            ].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t(tx("Public contact value"))}>
          <Input
            aria-label={t(tx("Public contact value"))}
            value={contact.value}
            maxLength={300}
            onChange={(e) => setContact({ ...contact, value: e.target.value })}
          />
        </FormField>
        <FormField label={t(tx("Contact role"))}>
          <Select
            aria-label={t(tx("Contact role"))}
            value={contact.role}
            onChange={(e) =>
              setContact({
                ...contact,
                role: e.target.value as LeadContact["role"],
              })
            }
          >
            {[
              "ADVERTISED_DESTINATION",
              "ADVERTISER",
              "SALES_CONTACT",
              "AGENCY",
              "UNKNOWN",
            ].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </Select>
        </FormField>
        <FormField label={t(tx("Evidence for the contact"))}>
          <Textarea
            aria-label={tx("Contact evidence")}
            value={contact.evidence}
            maxLength={500}
            rows={3}
            onChange={(e) =>
              setContact({ ...contact, evidence: e.target.value })
            }
          />
        </FormField>
        <p className="text-xs text-neutral-400">
          {t(
            "A channel link is not automatically the advertiser or sales contact. Instagram is a manual business reference only.",
          )}
        </p>
      </div>
    </Modal>
  );
}
