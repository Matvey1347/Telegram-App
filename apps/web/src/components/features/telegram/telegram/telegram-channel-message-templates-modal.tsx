"use client";

import { Ellipsis, Plus } from "lucide-react";
import type { TelegramMessageTemplateScopeMode } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import {
  Button,
  Card,
  ErrorState,
  LoadingState,
} from "@/components/ui/primitives";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { useAppearance } from "@/providers/appearance-provider";
import { MessageTemplateActions } from "./message-template-actions";
import { MessageTemplatesFrame } from "./message-templates-frame";
import { DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON } from "./telegram-channel-message-template-draft";
import { TelegramChannelMessageTemplateEditor } from "./telegram-channel-message-template-editor";
import { TelegramChannelAvatarList } from "./telegram-channel-avatar-list";
import { useMessageTemplatesWindow } from "./use-message-templates-window";
import { MessageTemplatesModalV2 } from "./v2/message-templates-modal-v2";
import { useUiText } from "@/i18n/ui-text";

type TemplateScope = {
  scopeMode: TelegramMessageTemplateScopeMode;
  networkId?: string | null;
  channelIds: string[];
};

export type MessageTemplatesModalProps = {
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
  onClose: () => void;
};

/** Saved messages: the one place where the two designs part. */
export function TelegramChannelMessageTemplatesModal(
  props: MessageTemplatesModalProps,
) {
  return useAppearance().appearance.design === "v2" ? (
    <MessageTemplatesModalV2 {...props} />
  ) : (
    <MessageTemplatesModalClassic {...props} />
  );
}

function MessageTemplatesModalClassic({
  channels,
  networks,
  onClose,
}: MessageTemplatesModalProps) {
  const tx = useUiText();
  const state = useMessageTemplatesWindow();
  const { templates } = state;
  return (
    <MessageTemplatesFrame state={state} onClose={onClose}>
      {state.editor ? (
        <TelegramChannelMessageTemplateEditor
          {...state.editorProps}
          channels={channels}
          networks={networks}
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="max-w-2xl text-sm leading-5 text-neutral-400">
              {tx("Create reusable Telegram channel lists from live links, TgStat settings and product prices. Saved templates are shared in this workspace; unfinished drafts stay on this device.")}
            </p>
            <Button type="button" onClick={state.draftPicker.onCreateNew}>
              <Plus size={16} /> {tx("New template")}
            </Button>
          </div>
          <ModalDraftPicker {...state.draftPicker} />
          <section>
            <h3 className="mb-2 text-sm font-semibold text-neutral-200">
              {tx("Saved templates")}
            </h3>
            {templates.isLoading ? <LoadingState /> : null}
            {templates.isError ? (
              <ErrorState text={tx("Could not load message templates.")} />
            ) : null}
            {!templates.isLoading && !templates.data?.length ? (
              <Card className="text-sm text-neutral-400">
                {tx("No saved templates yet. Create one or continue a local draft.")}
              </Card>
            ) : null}
            <div className="grid gap-2 md:grid-cols-2">
              {templates.data?.map((template) => (
                <Card key={template.id} className="flex items-center gap-3 p-3">
                  <IconAvatar
                    icon={
                      template.iconPresentation ||
                      DEFAULT_TELEGRAM_MESSAGE_TEMPLATE_ICON
                    }
                    label={template.title || tx("Untitled template")}
                    size="sm"
                    decorative
                  />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block max-w-full text-left"
                      onClick={() => state.openTemplate(template)}
                    >
                      <span className="block truncate font-medium text-white">
                        {template.title || tx("Untitled template")}
                      </span>
                    </button>
                    <TemplateScopeSummary
                      scope={template}
                      channels={channels}
                      networks={networks}
                    />
                  </div>
                  <MessageTemplateActions
                    {...state.actionsOf(template)}
                    name={template.title || "template"}
                    triggerClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-neutral-700 text-neutral-200 hover:bg-neutral-800"
                    triggerIcon={<Ellipsis size={18} />}
                  />
                </Card>
              ))}
            </div>
          </section>
        </div>
      )}
    </MessageTemplatesFrame>
  );
}

function TemplateScopeSummary({
  scope,
  channels,
  networks,
}: {
  scope: TemplateScope;
  channels: TelegramChannel[];
  networks: TelegramChannelNetwork[];
}) {
  const tx = useUiText();
  const network =
    scope.scopeMode === "NETWORK"
      ? scope.networkId
        ? networks.find((item) => item.id === scope.networkId)
        : networks.find((item) => item.isSystem)
      : null;
  const scopedChannels = network
    ? network.channels
    : scope.channelIds.flatMap((id) => {
        const channel = channels.find((item) => item.id === id);
        return channel ? [channel] : [];
      });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      {network ? (
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-neutral-400">
          <IconAvatar
            icon={network.iconPresentation ?? null}
            label={network.name}
            size="xs"
            decorative
          />
          <span className="max-w-36 truncate">{tx("{name} network", { name: network.name })}</span>
        </span>
      ) : null}
      {network ? null : (
        <TelegramChannelAvatarList
          channels={scopedChannels}
          ariaLabel={tx("Show {count} template channels", { count: scopedChannels.length })}
        />
      )}
    </div>
  );
}
