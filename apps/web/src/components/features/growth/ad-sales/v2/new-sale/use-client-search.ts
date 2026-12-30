import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { TelegramAdvertiser, TelegramLeadRotationClient } from "@telegram-system/shared";
import { advertiserContact, canonicalTelegramUsername } from "../../../crm/crm-client-field";
import { telegramAdSalesKeys } from "@/lib/query-keys";
import type { NewSale } from "./shared";

/** How long a finished sale waits for the client search, in ms. */
const MAX_WAIT = 3_000;

/**
 * The client of the sale: typed, found in the base or picked from a list. It lives in the window, not in the
 * first question, so a client found after "Next" is still that client and not a duplicate.
 */
export function useClientSearch({ sale, onSearch, originTouchedRef, enabled, initial, frozen, workspaceId }: {
  sale: NewSale; onSearch: (query: string) => Promise<(TelegramAdvertiser | TelegramLeadRotationClient)[]>; originTouchedRef: RefObject<boolean>; enabled: boolean;
  /** The client the window was opened for. */
  initial?: TelegramAdvertiser | null;
  /** The sale is being sent: a late answer changes nothing in it. */
  frozen: boolean; workspaceId?: string;
}) {
  const { advertiserContact: contact, selectedAdvertiserId } = sale;
  const typed = contact.trim().replace(/^@+/, "");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typed), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const searching = !selectedAdvertiserId && typed.length >= 2;
  const found = useQuery({
    queryKey: sale.leads ? telegramAdSalesKeys.leadRotation(workspaceId, query) : ["telegram-ad-sales", "new-sale-clients", query],
    queryFn: () => onSearch(query),
    enabled: enabled && searching && query.length >= 2,
    staleTime: 30_000,
  });
  const settled = searching && query === typed && found.isSuccess;

  const select = (client: TelegramAdvertiser | TelegramLeadRotationClient) => {
    sale.setSelectedAdvertiser(client);
    sale.setSelectedAdvertiserId(client.id);
    sale.setAdvertiserMatches([]);
    sale.setAdvertiserContact("email" in client ? advertiserContact(client) : client.telegramUsername ?? client.displayName);
    sale.setAdvertiserTelegram(canonicalTelegramUsername(client.telegramUsername ?? ""));
    if (!originTouchedRef.current) sale.setSaleOrigin(client.totalSalesCount > 0 ? "REPEAT" : "DIRECT");
  };
  /** Another client: what was chosen for the previous one does not carry over. */
  const pick = (client: TelegramAdvertiser | TelegramLeadRotationClient) => {
    if (client.id === selectedAdvertiserId) return;
    originTouchedRef.current = false;
    select(client);
  };
  const type = (value: string) => {
    originTouchedRef.current = false;
    sale.setSaleOrigin("DIRECT");
    sale.setAdvertiserContact(value);
    sale.setAdvertiserTelegram(canonicalTelegramUsername(value));
    sale.setSelectedAdvertiser(null);
    sale.setSelectedAdvertiserId(null);
  };
  // A typed username of an existing client is that client, with or without "@" and in any case.
  const username = canonicalTelegramUsername(contact);
  const same = settled && username ? found.data?.find(client => canonicalTelegramUsername(client.telegramUsername ?? "") === username) : undefined;
  useEffect(() => {
    if (same && !frozen) select(same);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per matched client
  }, [same?.id, frozen]);
  // Still unknown whether the typed username is an existing client; a failed search does not hold the sale.
  const failed = searching && query === typed && found.isError;
  const pending = enabled && searching && Boolean(username) && !failed && (!settled || Boolean(same));
  const latest = useRef(sale), waiting = useRef<((sale: NewSale) => void)[]>([]);
  useEffect(() => {
    latest.current = sale;
    if (!pending) waiting.current.splice(0).forEach(resolve => resolve(sale));
  });
  /** The form once the typed client is looked up, or as it is when the answer does not come. */
  const settle = () => pending ? new Promise<NewSale>(resolve => {
    const timer = window.setTimeout(() => resolve(latest.current), MAX_WAIT);
    waiting.current.push(found => { window.clearTimeout(timer); resolve(found); });
  }) : Promise.resolve(latest.current);
  const preset = enabled && initial && initial.id === selectedAdvertiserId ? initial : undefined;
  useEffect(() => {
    if (preset) select(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; a hand-made choice is kept by the ref
  }, [preset?.id]);
  const loading = enabled && searching && !settled && !failed;
  return { searching, query, settled, failed, loading, found: query === typed ? found.data ?? [] : [], pick, type, settle };
}
