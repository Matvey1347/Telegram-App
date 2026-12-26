"use client";

import type { TelegramInviteLinkOption } from "@/lib/api";
import { FormField } from "@/components/ui/primitives";
import { TelegramInviteLinkSelect } from "./telegram-invite-link-select";
import { TelegramInviteLinkCreateInline } from "./telegram-invite-link-create-inline";

export function ChannelInviteLinkSelectField({
  label,
  required,
  value,
  links,
  placeholder,
  helpText,
  disabled,
  loading,
  onOpen,
  onChange,
  onCreate,
  channelId,
  onLinkCreated,
}: {
  channelId?: string;
  onLinkCreated?: (link: TelegramInviteLinkOption) => void;
  label: string;
  required?: boolean;
  value: string;
  links: TelegramInviteLinkOption[];
  placeholder: string;
  helpText?: string;
  disabled?: boolean;
  loading?: boolean;
  onOpen: () => void;
  onChange: (value: string) => void;
  onCreate?: (url: string) => void | Promise<void>;
}) {
  return (
    <FormField label={label} required={required}>
      <TelegramInviteLinkSelect
        value={value}
        links={links}
        onChange={onChange}
        disabled={disabled}
        onOpen={onOpen}
        loading={loading}
        placeholder={placeholder}
        onCreate={onCreate}
      />
      {channelId && <TelegramInviteLinkCreateInline channelId={channelId} onCreated={(link) => { onLinkCreated?.(link); onChange(link.id); }} />}
      {helpText ? <p className="text-xs text-neutral-500">{helpText}</p> : null}
    </FormField>
  );
}
