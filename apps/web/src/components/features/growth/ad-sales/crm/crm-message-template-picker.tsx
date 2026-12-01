"use client";

import { ErrorState } from "@/components/ui/primitives";
import { useEffect, useMemo } from "react";
import type { TelegramChannelMessageTemplate } from "@telegram-system/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Slash } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { renderSavedTelegramMessageTemplate, savedTelegramMessageTemplateSource } from "@/components/features/telegram/telegram/render-saved-telegram-message-template";
import { telegramChannelMessageTemplatesApi, telegramMessageTemplateKeys } from "@/lib/features/telegram/telegram-channel-message-templates-api";

export function crmTemplateToken(text: string) {
  return /(?:^|\s)[#/]([\p{L}\p{N}_-]*)$/u.exec(text)?.[1];
}

export function CrmMessageTemplatePicker({ text, token, onInsert }: {
  text: string;
  token: string;
  onInsert: (original: string, rendered: string) => void;
}) {
  const client = useQueryClient();
  const templates = useQuery({
    queryKey: telegramMessageTemplateKeys.list(),
    queryFn: telegramChannelMessageTemplatesApi.list,
    staleTime: 60_000,
  });
  const insert = useMutation({
    mutationFn: ({ template }: { template: TelegramChannelMessageTemplate; draft: string; shortcut: string }) =>
      renderSavedTelegramMessageTemplate(client, template),
    onSuccess: (rendered, { draft, shortcut }) => onInsert(draft, draft.slice(0, -(shortcut.length + 1)) + rendered),
  });
  const matches = useMemo(() => templates.data?.filter((item) =>
    (item.title ?? "Список каналов").toLocaleLowerCase().includes(token.toLocaleLowerCase()),
  ) ?? [], [templates.data, token]);
  // A selection shares the same query even if prefetch is still in flight.
  useEffect(() => {
    for (const { id } of matches.slice(0, 4)) {
      void client.prefetchQuery(savedTelegramMessageTemplateSource(id));
    }
  }, [client, matches]);

  return (
    <section aria-label="Сохранённые сообщения" className="mb-2 max-h-52 overflow-auto rounded-xl border border-neutral-700 bg-neutral-900 p-2 text-sm">
      <p className="flex items-center gap-2 px-2 py-1 font-medium"><Slash size={16} /> Сохранённые сообщения</p>
      {templates.isPending && <p role="status" className="px-2 py-1 text-neutral-400">Загружаю шаблоны…</p>}
      {templates.isError && <ErrorState text="Не удалось загрузить шаблоны." onRetry={() => void templates.refetch()} />}
      {insert.isError && <p role="alert" className="px-2 py-1 text-rose-300">Не удалось подготовить шаблон. Повторите попытку.</p>}
      {templates.isSuccess && !matches.length && <p className="px-2 py-1 text-neutral-400">Шаблоны не найдены.</p>}
      {matches.map((item) => (
        <button key={item.id} type="button" disabled={insert.isPending}
          onPointerEnter={() => void client.prefetchQuery(savedTelegramMessageTemplateSource(item.id))}
          onFocus={() => void client.prefetchQuery(savedTelegramMessageTemplateSource(item.id))}
          onClick={() => insert.mutate({ template: item, draft: text, shortcut: token })}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-neutral-800 disabled:opacity-50">
          {item.iconPresentation ? <span aria-hidden className="flex"><IconAvatar icon={item.iconPresentation} label="" size="xs" decorative bordered={false} className="!rounded-none !border-0 !bg-transparent" /></span> : <FileText size={16} className="shrink-0 text-sky-400" aria-hidden />}
          <span className="truncate">{item.title || "Список каналов"}</span>
        </button>
      ))}
    </section>
  );
}
