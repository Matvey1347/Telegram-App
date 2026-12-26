"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramAdvertiserChannel } from "@telegram-system/shared";
import { CustomSelect } from "@/components/ui/custom-select";
import { Button } from "@/components/ui/primitives";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import { authApi, telegramAdSalesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { authKeys } from "@/lib/query-keys";
import { LinkError } from "./crm-client-link-row";
import { clientChannelsKey, useClientChange, useLinkText } from "./crm-client-link-text";

/**
 * A closed channel is not told by its link: a person says which of the channels
 * we administer it is. An API released earlier sends no `chosen` and has no list.
 */
export function ChannelChoice({ channel }: { channel: TelegramAdvertiserChannel }) {
  const { t } = useLinkText();
  const { chosen, chosenTitle, access, telegramChannelId } = channel;
  if (telegramChannelId || chosen === undefined || (!chosen && access?.state !== "unknown")) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {chosen && chosenTitle ? <p className="min-w-0 break-words text-xs text-neutral-300">{t("crmClients.channels.chosen", { name: channelName(chosenTitle) })}</p> : null}
      <Choice channel={channel} />
    </div>
  );
}

function Choice({ channel: { id, advertiserId, title, chosen } }: { channel: TelegramAdvertiserChannel }) {
  const { t } = useLinkText();
  const [open, setOpen] = useState(false);
  const change = useClientChange(advertiserId);
  const me = useQuery({ queryKey: authKeys.me(), queryFn: authApi.me, staleTime: 5 * 60_000 });
  const rights = me.data?.workspace.access;
  const allowed = !!rights && (rights.isOwner || ["mtproto.manageOwn", "mtproto.manageAny"].some((key) => rights.permissionKeys.includes(key)));
  const options = useQuery({
    queryKey: [...clientChannelsKey(advertiserId), "options"],
    queryFn: () => telegramAdSalesApi.listAdvertiserChannelOptions(advertiserId),
    enabled: allowed && open,
  });
  if (!allowed) return null;
  const choose = (place: string | null) =>
    change.mutate(() => telegramAdSalesApi.chooseAdvertiserChannel(advertiserId, id, place), { onSuccess: () => setOpen(false) });
  if (!open)
    return (
      <Button type="button" variant="secondary" className="h-8 px-2 text-xs" onClick={() => { change.reset(); setOpen(true); }}>
        {t(chosen ? "crmClients.channels.change" : "crmClients.channels.choose")}
      </Button>
    );
  return (
    <div className="w-full space-y-2">
      <CustomSelect
        value=""
        ariaLabel={t("crmClients.channels.chooseFor", { name: channelName(title) })}
        placeholder={t("crmClients.channels.choose")}
        emptyLabel={t("crmClients.channels.noOptions")}
        loading={options.isPending}
        loadingLabel={t("crmClients.links.loading")}
        disabled={change.isPending || options.isError}
        onChange={choose}
        options={(options.data ?? []).map((option) => {
          const name = channelName(option.title);
          return {
            value: option.id,
            label: name,
            icon: <StepAvatar channel size="sm" name={name} />,
            // What does not fit is cut at the end, so the warning goes first.
            meta: [option.canManageInviteLinks ? null : t("crmClients.channels.noLinkRight"), option.username ? `@${option.username}` : null].filter(Boolean).join(" · ") || undefined,
          };
        }).sort((a, b) => a.label.localeCompare(b.label))}
      />
      <p className="text-xs text-neutral-500">{t("crmClients.channels.chooseHint")}</p>
      {options.isError ? <p role="alert" className="text-xs text-amber-200">{t("crmClients.channels.optionsFailed")}</p> : null}
      <LinkError errorKey={change.errorKey} />
      <div className="flex flex-wrap gap-2">
        {chosen ? (
          <Button type="button" variant="secondary" className="h-8 px-2 text-xs" disabled={change.isPending} onClick={() => choose(null)}>
            {t("crmClients.channels.unchoose")}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" className="h-8 px-2 text-xs" onClick={() => setOpen(false)}>{t("crmClients.links.cancel")}</Button>
      </div>
    </div>
  );
}
