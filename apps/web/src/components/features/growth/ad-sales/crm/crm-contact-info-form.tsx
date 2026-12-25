"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import type { CrmContactDetail } from "@telegram-system/shared";
import type { UpdateCrmContactPayload } from "@/lib/features/growth/telegram-crm-api";
import { Button, FormField, Input, Textarea } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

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
  error,
  onSave,
  onSyncTelegram,
}: {
  contact: CrmContactDetail;
  canEdit: boolean;
  pending: boolean;
  error: boolean;
  onSave: (payload: UpdateCrmContactPayload) => void;
  onSyncTelegram: (reference: string) => void;
}) {
  const tx = useUiText();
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
        <FormField label={tx("Name")} required>
          <Input {...field("displayName")} aria-label={tx("Name")} required />
        </FormField>
        <FormField label={tx("Telegram username")}>
          <div className="flex gap-2">
            <Input {...field("telegramUsername")} aria-label={tx("Telegram username")} placeholder={tx("username")} />
            <Button type="button" variant="secondary" disabled={!canEdit || pending || (!values.telegramUsername.trim() && !values.phone.trim())} onClick={() => onSyncTelegram(values.telegramUsername.trim() || values.phone.trim())} title={tx("Sync profile from Telegram")}>
              <RefreshCw size={15} />{" "}{tx("Sync")}
            </Button>
          </div>
        </FormField>
        <FormField label={tx("Phone")}>
          <Input {...field("phone")} aria-label={tx("Phone")} />
        </FormField>
        <FormField label={tx("Email")}>
          <Input {...field("email")} aria-label={tx("Email")} type="email" />
        </FormField>
        <FormField label={tx("Website")}>
          <Input {...field("website")} aria-label={tx("Website")} />
        </FormField>
        <div className="sm:col-span-2">
          <FormField label={tx("Description")}>
            <Textarea
              {...field("description")}
              aria-label={tx("Description")}
              rows={3}
            />
          </FormField>
        </div>
      </div>
      {error ? (
        <p className="text-sm text-rose-300">
          {tx("Contact changes could not be saved.")}
        </p>
      ) : null}
      {canEdit ? (
        <div className="flex justify-end">
          <Button type="submit" loading={pending}>
            {tx("Save changes")}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-neutral-500">
          {tx("You do not have permission to edit this contact.")}
        </p>
      )}
    </form>
  );
}
