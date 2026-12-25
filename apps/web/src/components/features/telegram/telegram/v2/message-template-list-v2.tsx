"use client";

import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import {
  Button,
  Card,
  ErrorState,
  LoadingState,
} from "@/components/ui/primitives";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { TelegramChannelAvatarList } from "../telegram-channel-avatar-list";
import { DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON } from "../telegram-channel-message-template-draft";
import { useMessageTemplateText } from "../use-message-template-text";

/** Saved templates of the new design: one line per template. */
export function MessageTemplateListV2({
  templates,
  loading,
  failed,
  channels,
  networks,
  onCreate,
  onOpen,
  renderActions,
}: {
  templates: TelegramChannelMessageTemplate[] | undefined;
  loading: boolean;
  failed: boolean;
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  onCreate: () => void;
  onOpen: (template: TelegramChannelMessageTemplate) => void;
  renderActions: (
    template: TelegramChannelMessageTemplate,
    name: string,
  ) => ReactNode;
}) {
  const { say } = useMessageTemplateText();
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-neutral-200">
          {say("messageTemplates.saved")}
        </h3>
        <Button type="button" onClick={onCreate}>
          <Plus size={16} /> {say("messageTemplates.new")}
        </Button>
      </div>
      {loading ? <LoadingState /> : null}
      {failed ? (
        <ErrorState text={say("messageTemplates.loadFailed")} />
      ) : null}
      {!loading && !templates?.length ? (
        <Card className="text-sm text-neutral-400">
          {say("messageTemplates.empty")}
        </Card>
      ) : null}
      <div className="grid gap-1.5 md:grid-cols-2">
        {templates?.map((template) => {
          const name = template.title || say("messageTemplates.untitled");
          return (
            <div
              key={template.id}
              data-template-row
              className="flex min-w-0 items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900 py-1 pl-3 pr-1"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                onClick={() => onOpen(template)}
              >
                <IconAvatar
                  icon={
                    template.iconPresentation ||
                    DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON
                  }
                  label={name}
                  size="xs"
                  decorative
                  plain
                />
                <span className="min-w-0 truncate font-medium text-white">
                  {name}
                </span>
              </button>
              <TemplateScope
                template={template}
                channels={channels}
                networks={networks}
              />
              {renderActions(template, name)}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Its network, or its channels' avatars with their number (opens the list). */
function TemplateScope({
  template,
  channels,
  networks,
}: {
  template: TelegramChannelMessageTemplate;
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
}) {
  const { say, channelCount } = useMessageTemplateText();
  const network =
    template.scopeMode === "NETWORK"
      ? template.networkId
        ? networks.find((item) => item.id === template.networkId)
        : networks.find((item) => item.isSystem)
      : null;
  if (network)
    return (
      // Capped so that a long network name never pushes the template name out.
      <span
        data-template-scope
        className="flex min-w-0 max-w-[45%] items-center gap-1.5 text-xs text-neutral-400"
      >
        <IconAvatar
          icon={network.iconPresentation ?? null}
          label={network.name}
          size="xs"
          decorative
          plain
        />
        <span className="truncate">
          {say("messageTemplates.scope.network", { name: network.name })}
        </span>
      </span>
    );
  const scoped = template.channelIds.flatMap((id) => {
    const channel = channels.find((item) => item.id === id);
    return channel ? [channel] : [];
  });
  return (
    <div data-template-scope className="shrink-0">
      <TelegramChannelAvatarList
        channels={scoped}
        countLabel={channelCount(scoped.length)}
        ariaLabel={say("messageTemplates.scope.show", { count: scoped.length })}
      />
    </div>
  );
}
