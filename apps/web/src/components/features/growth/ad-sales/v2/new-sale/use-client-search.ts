import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type RefObject } from "react";
import type { TelegramAdvertiser } from "@telegram-system/shared";
import { advertiserContact, canonicalTelegramUsername } from "../../../crm/crm-client-field";
import type { NewSale } from "./shared";

/**
 * The client of the sale: typed, found in the base or picked from a list. It lives in the window, not in the
 * first question, so a client found after "Next" is still that client and not a duplicate.
 */
export function useClientSearch({ sale, onSearch, originTouchedRef, enabled, initial }: {
  sale: NewSale; onSearch: (query: string) => Promise<TelegramAdvertiser[]>; originTouchedRef: RefObject<boolean>; enabled: boolean;
  /** The client the window was opened for. */
  initial?: TelegramAdvertiser | null;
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
    queryKey: ["telegram-ad-sales", "new-sale-clients", query],
    queryFn: () => onSearch(query),
    enabled: enabled && searching && query.length >= 2,
    staleTime: 30_000,
  });
  const settled = searching && query === typed && found.isSuccess;

  const select = (client: TelegramAdvertiser) => {
    sale.setSelectedAdvertiser(client);
    sale.setSelectedAdvertiserId(client.id);
    sale.setAdvertiserMatches([]);
    sale.setAdvertiserContact(advertiserContact(client));
    sale.setAdvertiserTelegram(canonicalTelegramUsername(client.telegramUsername ?? ""));
    if (!originTouchedRef.current) sale.setSaleOrigin(client.totalSalesCount > 0 ? "REPEAT" : "DIRECT");
  };
  /** Another client: what was chosen for the previous one does not carry over. */
  const pick = (client: TelegramAdvertiser) => {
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
    if (same) select(same);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per matched client
  }, [same?.id]);
  const preset = enabled && initial && initial.id === selectedAdvertiserId ? initial : undefined;
  useEffect(() => {
    if (preset) select(preset);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; a hand-made choice is kept by the ref
  }, [preset?.id]);
  return { searching, settled, failed: searching && found.isError, found: found.data ?? [], pick, type };
}
