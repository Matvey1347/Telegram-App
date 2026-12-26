import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import type { CrmContactsListResult } from "@telegram-system/shared";
import { telegramCrmApi, type CrmContactsParams } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

let generation = 0;

export function useCrmContactPages(params: CrmContactsParams) {
  const client = useQueryClient();
  const key = telegramCrmKeys.contactList(params);
  const first = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => ({
      ...(await telegramCrmApi.listContacts(params, signal)),
      pagesGeneration: ++generation,
    }),
    staleTime: 60_000,
  });
  const progress = useRef<{ key: string; pages: Set<number> }>({ key: "", pages: new Set() });
  const identity = JSON.stringify([params, first.data?.pagesGeneration]);
  const rest = useQuery({
    queryKey: ["telegram-crm", "contact-pages", params, first.data?.pagesGeneration],
    enabled: Boolean(first.data && first.data.pagination.totalPages > 1 && !first.isFetching),
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      if (progress.current.key !== identity) progress.current = { key: identity, pages: new Set() };
      const completed = progress.current.pages;
      const total = first.data!.pagination.totalPages;
      let next = 2;
      let error: unknown;
      const worker = async () => {
        while (!signal.aborted && !error) {
          while (completed.has(next)) next++;
          const page = next++;
          if (page > total) return;
          try {
            const result = await telegramCrmApi.listContacts({ ...params, page }, signal);
            if (signal.aborted) return;
            completed.add(page);
            client.setQueryData<CrmContactsListResult>(key, (current) => {
              if (!current) return current;
              const contacts = new Map(current.items.map((item) => [item.id, item]));
              for (const item of result.items) contacts.set(item.id, item);
              return { ...current, items: [...contacts.values()] };
            });
          } catch (caught) { error = caught; }
        }
      };
      await Promise.all([worker(), worker()]);
      if (error) throw error;
      return true;
    },
  });
  return { ...first, loadingPages: rest.isFetching, pagesError: rest.error, retryPages: rest.refetch };
}
