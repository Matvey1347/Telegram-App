import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type { CrmContactListItem, CrmContactsListResult } from "@telegram-system/shared";
import { telegramCrmApi, type CrmContactsParams } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

type Progress = { generation: string; pages: Map<number, CrmContactListItem[]> };

export function useCrmContactPages(params: CrmContactsParams) {
  const client = useQueryClient();
  const key = telegramCrmKeys.contactList(params);
  const progress = useRef<Progress | null>(null);
  const first = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      await client.cancelQueries({ queryKey: telegramCrmKeys.contactPages() });
      const previous = client.getQueryData<CrmContactsListResult>(key);
      const result = await telegramCrmApi.listContacts(params, signal);
      const pagesGeneration = crypto.randomUUID();
      progress.current = { generation: pagesGeneration, pages: new Map([[1, result.items]]) };
      if (result.pagination.totalPages <= 1 || !previous) return { ...result, pagesGeneration, pagesFirstItems: result.items };
      const items = new Map(previous.items.map((item) => [item.id, item]));
      for (const item of result.items) items.set(item.id, item);
      return { ...result, items: [...items.values()], pagesGeneration, pagesFirstItems: result.items };
    },
    staleTime: 60_000,
  });
  const rest = useQuery({
    queryKey: telegramCrmKeys.contactPageBatch(params, first.data?.pagesGeneration),
    enabled: Boolean(first.data?.pagesGeneration && !first.isPlaceholderData && first.data.pagination.totalPages > 1 && !first.isFetching),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const current = first.data;
      if (!current) return true;
      if (!progress.current || progress.current.generation !== current.pagesGeneration) {
        progress.current = { generation: current.pagesGeneration, pages: new Map([[1, current.pagesFirstItems]]) };
      }
      const run = progress.current;
      const total = first.data.pagination.totalPages;
      let next = 2;
      let error: unknown;
      const batch = new AbortController();
      const cancel = () => batch.abort();
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      const worker = async () => {
        while (!batch.signal.aborted && !error) {
          while (run.pages.has(next)) next++;
          const page = next++;
          if (page > total) return;
          try {
            const result = await telegramCrmApi.listContacts({ ...params, page }, batch.signal);
            if (batch.signal.aborted) return;
            run.pages.set(page, result.items);
            client.setQueryData<CrmContactsListResult>(key, (current) => {
              if (!current) return current;
              const contacts = new Map(current.items.map((item) => [item.id, item]));
              for (const item of result.items) contacts.set(item.id, item);
              if (run.pages.size === total) {
                const ordered = [...run.pages.entries()].sort(([a], [b]) => a - b).flatMap(([, items]) => items);
                return { ...current, items: [...new Set(ordered.map((item) => item.id))].map((id) => contacts.get(id)!) };
              }
              return { ...current, items: [...contacts.values()] };
            });
          } catch (caught) {
            if (!batch.signal.aborted) { error = caught; batch.abort(); }
          }
        }
      };
      await Promise.all([worker(), worker()]);
      signal.removeEventListener("abort", cancel);
      if (error) throw error;
      return true;
    },
  });
  const loadingPages = Boolean(first.data && (first.isFetching || first.isPlaceholderData || rest.isFetching));
  return { ...first, loadingPages, pagesError: rest.error, retryPages: rest.refetch };
}
