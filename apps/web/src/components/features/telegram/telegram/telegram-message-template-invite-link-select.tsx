"use client";

import { useState } from "react";
import type { TelegramMessageTemplateInviteLink } from "@telegram-system/shared";
import { CustomSelect } from "@/components/ui/primitives";
import { isTelegramInviteLink } from "@/lib/features/telegram/telegram-invite-link-options";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { TelegramInviteLinkOptionLabel } from "./telegram-invite-link-option-label";
import { useMessageTemplateText } from "./use-message-template-text";

export function TelegramMessageTemplateInviteLinkSelect({
  channelId,
  links,
  value,
  onChange,
}: {
  channelId: string;
  links: TelegramMessageTemplateInviteLink[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { say } = useMessageTemplateText();
  const [added, setAdded] = useState<TelegramMessageTemplateInviteLink[]>([]);
  const options = [
    ...links,
    ...added.filter((link) => !links.some((item) => item.id === link.id)),
  ];
  const register = useRegisterTelegramInviteLink({
    channelId,
    onRegistered: (link, url) => {
      setAdded((current) => [
        ...current,
        { id: link.id, name: say("messageTemplates.link.imported"), url, isDefault: false },
      ]);
      onChange(link.id);
    },
  });
  return (
    <>
      <CustomSelect
        value={value}
        onChange={onChange}
        disabled={register.isPending}
        placeholder={say("messageTemplates.link.select")}
        frameLabel={say("messageTemplates.link.select")}
        options={options.map((link) => ({
          value: link.id,
          label: link.name,
          labelContent: (
            <TelegramInviteLinkOptionLabel
              link={{ ...link, isDefaultForChannel: link.isDefault }}
            />
          ),
          meta: link.url,
        }))}
        canCreateOption={(input) =>
          isTelegramInviteLink(input) &&
          !options.some((link) => link.url === input.trim())
        }
        createOptionLabel={() => say("messageTemplates.link.verify")}
        onCreateOption={async (url) => {
          await register.mutateAsync(url);
        }}
      />
      {register.isError ? (
        <p className="mt-1 text-xs text-rose-300">
          {say("messageTemplates.link.failed")}
        </p>
      ) : null}
    </>
  );
}
