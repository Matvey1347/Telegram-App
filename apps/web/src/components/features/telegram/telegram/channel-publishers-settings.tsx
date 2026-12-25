"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, ErrorState } from "@/components/ui/primitives";
import {
  telegramChannelsApi,
  type TelegramChannelSourceAccess,
} from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useAuth } from "@/hooks/use-auth";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { savedPublisherOrder } from "./channel-settings-saved";
import { telegramChannelsPermissions } from "./telegram-channels-permissions";

/** Bot publisher list of a channel: position 1 is primary, the rest are reserves. */
export function ChannelPublishersSettings({
  channelId,
  sources,
  draft,
  onDraftChange,
}: {
  channelId: string;
  sources: TelegramChannelSourceAccess[];
  draft: string[] | null;
  /** Also tells the saved order that the draft changes. */
  onDraftChange: (draft: string[] | null, saved: string[]) => void;
}) {
  const isRussian = useOptionalI18n()?.locale === "ru";
  const { canEdit } = telegramChannelsPermissions(useAuth().workspace?.access);
  const queryClient = useQueryClient();
  const bots = sources.filter((source) => source.sourceType === "BOT");
  const saved = savedPublisherOrder(sources);
  const order = draft ?? saved;
  const setDraft = (next: string[] | null) => onDraftChange(next, saved);
  const save = useMutation({
    mutationFn: () => telegramChannelsApi.setPublishers(channelId, order),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.analyticsSources(channelId),
      });
      setDraft(null);
    },
  });
  if (!bots.length) return null;

  const listed = [
    ...order.flatMap((id) => bots.filter((bot) => bot.sourceId === id)),
    ...bots.filter((bot) => !order.includes(bot.sourceId)),
  ];
  const moveUp = (index: number) => {
    const next = [...order];
    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
    setDraft(next);
  };

  return (
    <section className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-950/40 p-3">
      <h3 className="text-sm font-medium text-white">
        {isRussian ? "Публикаторы канала" : "Channel publishers"}
      </h3>
      <p className="text-xs text-neutral-400">
        {isRussian
          ? "Порядок действует, когда пост отправляет бот: сначала основной, затем резервные, затем боты без позиции."
          : "Applies when a bot sends the post: primary first, then reserves, then unassigned bots."}
      </p>
      <ul className="space-y-2">
        {listed.map((bot) => {
          const index = order.indexOf(bot.sourceId);
          const assigned = index >= 0;
          const name = bot.displayName;
          return (
            <li
              key={bot.sourceId}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-white">{name}</p>
                <p className="text-xs text-neutral-400">
                  {!assigned
                    ? isRussian
                      ? "Без позиции"
                      : "Unassigned"
                    : index === 0
                      ? isRussian
                        ? "Основной"
                        : "Primary"
                      : `${isRussian ? "Резервный" : "Reserve"} ${index}`}
                  {bot.permissions.canPostMessages
                    ? null
                    : isRussian
                      ? " · нет права публиковать"
                      : " · cannot post"}
                </p>
              </div>
              {canEdit && index > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={`${isRussian ? "Выше" : "Move up"} ${name}`}
                  disabled={save.isPending}
                  onClick={() => moveUp(index)}
                >
                  ↑
                </Button>
              ) : null}
              {canEdit ? (
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={`${assigned ? (isRussian ? "Убрать" : "Remove") : isRussian ? "Назначить" : "Assign"} ${name}`}
                  disabled={save.isPending}
                  onClick={() =>
                    setDraft(
                      assigned
                        ? order.filter((id) => id !== bot.sourceId)
                        : [...order, bot.sourceId],
                    )
                  }
                >
                  {assigned
                    ? isRussian
                      ? "Убрать"
                      : "Remove"
                    : isRussian
                      ? "Назначить"
                      : "Assign"}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {save.isError ? (
        <ErrorState
          text={
            isRussian
              ? "Не удалось сохранить порядок."
              : "Could not save the order."
          }
        />
      ) : null}
      {canEdit ? (
        <Button
          type="button"
          disabled={draft === null || save.isPending}
          onClick={() => save.mutate()}
        >
          {isRussian ? "Сохранить порядок" : "Save order"}
        </Button>
      ) : null}
    </section>
  );
}
