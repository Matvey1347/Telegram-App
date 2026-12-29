"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import type { CrmContactDetail } from "@telegram-system/shared";
import type { UpdateCrmContactPayload } from "@/lib/features/growth/telegram-crm-api";
import { Button, FormField, Input, Textarea } from "@/components/ui/primitives";

import { useContactInfoText } from "./crm-contact-info-text";

type ContactInfoValues = {
  displayName: string;
  telegramUsername: string;
  phone: string;
  email: string;
  website: string;
  description: string;
};

function valuesFromContact(contact: CrmContactDetail): ContactInfoValues {
  return {
    displayName: contact.displayName,
    telegramUsername: contact.telegramUsername ?? "",
    phone: contact.phone ?? "",
    email: contact.email ?? "",
    website: contact.website ?? "",
    description: contact.description ?? "",
  };
}

export function CrmContactInfoForm({
  contact,
  canEdit,
  pending,
  saveDisabled,
  error,
  onSave,
  onSyncTelegram,
}: {
  contact: CrmContactDetail;
  canEdit: boolean;
  pending: boolean;
  saveDisabled?: boolean;
  error: boolean;
  onSave: (payload: UpdateCrmContactPayload) => void;
  onSyncTelegram: (reference: string) => void;
}) {
  const t = useContactInfoText();
  const [values, setValues] = useState(() => valuesFromContact(contact));
  const field = (key: keyof ContactInfoValues) => ({
    value: values[key],
    disabled: !canEdit || pending,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValues((current) => ({ ...current, [key]: event.target.value })),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({
      displayName: values.displayName.trim(),
      telegramUsername: values.telegramUsername.trim() || null,
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
      website: values.website.trim() || null,
      description: values.description.trim() || null,
    });
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("common.memberForm.name")} required>
          <Input {...field("displayName")} aria-label={t("common.memberForm.name")} required />
        </FormField>
        <div className="min-w-0 sm:col-span-2"><FormField label={t("crmClients.info.username")}>
          <div className="flex gap-2">
            <Input className="min-w-0" {...field("telegramUsername")} aria-label={t("crmClients.info.username")} placeholder={t("crmClients.info.usernamePlaceholder")} />
            <Button type="button" variant="secondary" className="shrink-0 !px-3" disabled={!canEdit || pending || (!values.telegramUsername.trim() && !values.phone.trim())} onClick={() => onSyncTelegram(values.telegramUsername.trim() || values.phone.trim())} aria-label={t("crmClients.info.sync")} title={t("crmClients.info.syncTitle")}>
              <RefreshCw size={15} aria-hidden="true" />
            </Button>
          </div>
        </FormField></div>
        <FormField label={t("crmClients.info.phone")}>
          <Input {...field("phone")} aria-label={t("crmClients.info.phone")} />
        </FormField>
        <FormField label={t("crmClients.info.email")}>
          <Input {...field("email")} aria-label={t("crmClients.info.email")} type="email" />
        </FormField>
        <FormField label={t("crmClients.info.website")}>
          <Input {...field("website")} aria-label={t("crmClients.info.website")} />
        </FormField>
        <div className="sm:col-span-2">
          <FormField label={t("crmClients.info.description")}>
            <Textarea
              {...field("description")}
              aria-label={t("crmClients.info.description")}
              rows={3}
            />
          </FormField>
        </div>
      </div>
      {error ? (
        <p className="text-sm text-rose-300">
          {t("crmClients.info.saveError")}
        </p>
      ) : null}
      {canEdit ? (
        <div className="flex justify-end">
          <Button type="submit" loading={pending} disabled={saveDisabled}>
            {t("crmThread.saveEdit")}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-neutral-500">
          {t("crmClients.info.noPermission")}
        </p>
      )}
    </form>
  );
}
