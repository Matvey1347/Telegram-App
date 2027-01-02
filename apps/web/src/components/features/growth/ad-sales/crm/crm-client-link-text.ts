import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CLIENT_CHANNEL_NAME_REQUIRED, CLIENT_CHANNEL_TAKEN, CLIENT_INVITE_LINK_EXPIRED, CLIENT_LINK_USED } from "@telegram-system/shared";
import en from "@/i18n/locales/en/crm-clients";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";

export type LinkTextKey = Extract<
  keyof typeof en,
  `crmClients.${"links" | "channels" | "regional"}.${string}`
>;

export function useLinkText() {
  const i18n = useOptionalI18n();
  const t = (key: LinkTextKey, values: Record<string, string> = {}) =>
    i18n
      ? i18n.t(key, values)
      : en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");
  // A calendar day (`YYYY-MM-DD`) is read as UTC midnight, so it is shown in UTC.
  const day = (value: string) => {
    const date = new Date(value);
    const calendar = value.length === 10;
    const sameYear = (calendar ? date.getUTCFullYear() : date.getFullYear()) === new Date().getFullYear();
    return new Intl.DateTimeFormat(i18n?.locale === "ru" ? "ru-RU" : "en-GB", {
      day: "numeric",
      month: "short",
      ...(calendar ? { timeZone: "UTC" } : {}),
      ...(sameYear ? {} : { year: "numeric" }),
    })
      .format(date)
      .replace(/\.(?=\s|$)/g, "");
  };
  const count = (value: number) => value.toLocaleString(i18n?.locale === "ru" ? "ru-RU" : "en-GB");
  const compactCount = (value: number) => value.toLocaleString(i18n?.locale === "ru" ? "ru-RU" : "en-GB", {
    notation: "compact", maximumFractionDigits: 1,
  });
  return { t, day, count, compactCount };
}

export const clientLinksKey = (advertiserId: string) => ["telegram-advertiser-links", advertiserId];
export const clientLeadPriceKey = (advertiserId: string) => ["telegram-advertiser-lead-price", advertiserId];
export const clientChannelsKey = (advertiserId: string) => ["telegram-advertiser-channels", advertiserId];
export const channelCreativesKey = (advertiserId: string, channelId: string) => [...clientChannelsKey(advertiserId), channelId, "creatives"];
export const clientRegionalGridsKey = (advertiserId: string) => ["telegram-advertiser-regional-grids", advertiserId];

type Failure = { response?: { status?: number; data?: { code?: string; message?: string } } };

export const failureOf = (error: unknown) => (error as Failure | null)?.response;
export const nameNeeded = (error: unknown) => failureOf(error)?.data?.code === CLIENT_CHANNEL_NAME_REQUIRED;

/** One change of the client's channels or links; the lists and the grids made of them are read again after it. */
export function useClientChange(advertiserId: string, affectsChannels = false) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: clientLinksKey(advertiserId) }),
        queryClient.invalidateQueries({ queryKey: clientChannelsKey(advertiserId) }),
        queryClient.invalidateQueries({ queryKey: clientRegionalGridsKey(advertiserId) }),
        queryClient.invalidateQueries({ queryKey: clientLeadPriceKey(advertiserId) }),
        ...(affectsChannels ? [queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() })] : []),
      ]),
  });
  return { ...change, errorKey: linkErrorKey(change.error) };
}

export function linkErrorKey(error: unknown): LinkTextKey | null {
  const failure = failureOf(error);
  return !error || nameNeeded(error)
    ? null
    : failure?.data?.code === CLIENT_INVITE_LINK_EXPIRED
      ? "crmClients.channels.expired"
    : failure?.status === 409
      ? failure.data?.message === CLIENT_LINK_USED ? "crmClients.links.used"
        : failure.data?.message === CLIENT_CHANNEL_TAKEN ? "crmClients.channels.taken" : "crmClients.links.duplicate"
      : failure?.status !== 400
        ? "crmClients.links.failed"
        : failure.data?.message === "Rename the channel itself"
          ? "crmClients.links.inChannel"
          : "crmClients.links.invalid";
}
