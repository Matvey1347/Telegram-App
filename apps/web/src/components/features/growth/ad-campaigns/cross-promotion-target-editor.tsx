"use client";

import { PromoPicker, usePromoChoices } from "./promo-picker";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import {
  promosApi,
  type Promo,
  type TelegramChannel,
  type TelegramInviteLink,
  type TelegramInviteLinkOption,
} from "@/lib/api";
import { TelegramInviteLinkSelect } from "@/components/features/telegram/telegram/telegram-invite-link-select";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import {
  Button,
  FormField,
  Modal,
} from "@/components/ui/primitives";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { useUiText } from "@/i18n/ui-text";

export function CrossPromotionTargetEditor({
  channel,
  value,
  onChange,
  onResolved,
  showPromo = true,
  showChannelIdentity = true,
  framed = true,
  trailing,
  inviteLinkTitle,
}: {
  channel: TelegramChannel;
  value: CrossPromotionTargetInput;
  /** `automatic` marks a value the editor filled in by itself. */
  onChange: (value: CrossPromotionTargetInput, automatic?: boolean) => void;
  onResolved?: (value: {
    promo?: Promo;
    inviteLink?: TelegramInviteLinkOption;
  }) => void;
  showPromo?: boolean;
  showChannelIdentity?: boolean;
  framed?: boolean;
  trailing?: ReactNode;
  inviteLinkTitle?: string;
}) {
  const tx = useUiText();
  const [registeredLinks, setRegisteredLinks] = useState<TelegramInviteLink[]>(
    [],
  );
  const [creatingInviteLink, setCreatingInviteLink] = useState(false);
  const [inviteLinkPending, setInviteLinkPending] = useState(false);
  const [inviteLinkSearch, setInviteLinkSearch] = useState("");
  const promosQuery = usePromoChoices(channel.id, showPromo);
  const linkOptions = useTelegramInviteLinkOptions({
    channelId: channel.id,
    selectedId: value.inviteLinkId,
    seedLinks: registeredLinks,
    search: inviteLinkSearch,
    searchMinimumLength: 2,
  });
  const promoDetailQuery = useQuery({
    queryKey: ["cross-promotion", "promo-detail", value.promoId],
    queryFn: () => promosApi.get(value.promoId as string),
    enabled: showPromo && Boolean(value.promoId),
    staleTime: 30_000,
  });
  const promos = promosQuery.data ?? [];
  const links = linkOptions.links;
  const resolvedPromo =
    promoDetailQuery.data ??
    promos.find((promo) => promo.id === (value.promoId ?? ""));
  const resolvedInvite = links.find((link) => link.id === value.inviteLinkId);
  const registerLink = useRegisterTelegramInviteLink({
    channelId: channel.id,
    onRegistered: (result, url) => {
      const link: TelegramInviteLink = {
        id: result.id,
        telegramChannelId: channel.id,
        name: result.name,
        url: result.url || url,
        joinedCount: 0,
        requestedCount: 0,
        isRevoked: false,
      };
      setRegisteredLinks((current) => [
        ...current.filter((item) => item.id !== link.id),
        link,
      ]);
      const next = { ...value, inviteLinkId: link.id };
      onChange(next);
      onResolved?.({ promo: resolvedPromo, inviteLink: link });
    },
  });
  useEffect(() => {
    if (resolvedPromo || resolvedInvite)
      onResolved?.({ promo: resolvedPromo, inviteLink: resolvedInvite });
  }, [onResolved, resolvedInvite, resolvedPromo]);
  useEffect(() => {
    if (value.inviteLinkId || !linkOptions.initialLink) return;
    onChange({ ...value, inviteLinkId: linkOptions.initialLink.id }, true);
  }, [linkOptions.initialLink, onChange, value]);

  return (
    <section
      className={
        framed
          ? "rounded-xl border border-neutral-800 bg-neutral-950/55 p-3"
          : "p-0"
      }
    >
      {showChannelIdentity ? (
        <div className="mb-3 flex items-center gap-2">
          {channel.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={channel.photoUrl}
              alt=""
              className="h-8 w-8 rounded-full object-cover"
            />
          ) : (
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-800 text-xs">
              {channel.title.slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              {channel.title}
            </p>
            <p className="text-xs text-neutral-500">{tx("Channel being promoted")}</p>
          </div>
        </div>
      ) : null}
      <div
        className={`grid min-w-0 grid-cols-1 gap-3 ${
          showPromo
            ? trailing
              ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
              : "lg:grid-cols-2"
            : ""
        }`}
      >
        {showPromo ? (
          <div className="min-w-0">
            <FormField label={tx("Promo")} required>
              <PromoPicker
                value={value.promoId ?? ""}
                onChange={(promoId) => {
                  const selectedPromo = promos.find(
                    (promo) => promo.id === promoId,
                  );
                  const { customPost: _customPost, ...rest } = value;
                  const next = {
                    ...rest,
                    promoId,
                  };
                  onChange(next);
                  queueMicrotask(() =>
                    onResolved?.({
                      promo: selectedPromo,
                      inviteLink: resolvedInvite,
                    }),
                  );
                }}
                placeholder={
                  promosQuery.isLoading ? tx("Loading promos…") : tx("Select promo")
                }
                promos={promoDetailQuery.data ? [...promos, promoDetailQuery.data] : promos}
              />
            </FormField>
          </div>
        ) : null}
        <div className="min-w-0">
          <FormField label={tx("Tracking invite link")} required>
            <TelegramInviteLinkSelect
              value={value.inviteLinkId}
              onChange={(inviteLinkId) => {
                const next = { ...value, inviteLinkId };
                onChange(next);
                queueMicrotask(() =>
                  onResolved?.({
                    promo: resolvedPromo,
                    inviteLink: links.find((link) => link.id === inviteLinkId),
                  }),
                );
              }}
              onSearchChange={setInviteLinkSearch}
              onOpen={linkOptions.requestAll}
              loading={linkOptions.loading}
              placeholder={tx("Select invite link")}
              links={links}
              onCreate={async (url) => {
                await registerLink.mutateAsync(url);
              }}
            />
          </FormField>
          <Button
            type="button"
            className="mt-2 w-full whitespace-normal px-2"
            onClick={() => setCreatingInviteLink(true)}
          >
            {tx("Create a new invite link")}
          </Button>
          <Modal
            open={creatingInviteLink}
            onClose={() => setCreatingInviteLink(false)}
            loading={inviteLinkPending}
            title={tx("Create tracking invite link")}
            size="sm"
          >
            <div className="min-w-0">
              <TelegramInviteLinkCreateInline
            initialTitle={inviteLinkTitle}
                channelId={channel.id}
                open
                onOpenChange={(next) => {
                  setCreatingInviteLink(next);
                  if (!next) setInviteLinkPending(false);
                }}
                onPendingChange={setInviteLinkPending}
                onCreated={(link) => {
                  setRegisteredLinks((current) => [
                    ...current.filter((item) => item.id !== link.id),
                    link,
                  ]);
                  const next = { ...value, inviteLinkId: link.id };
                  onChange(next);
                  onResolved?.({ promo: resolvedPromo, inviteLink: link });
                  setCreatingInviteLink(false);
                }}
              />
            </div>
          </Modal>
        </div>
        {trailing ? (
          <div className="flex min-w-0 self-start items-start pt-6">
            {trailing}
          </div>
        ) : null}
      </div>
      {registerLink.isError ? (
        <p className="mt-2 text-xs text-rose-300">
          {tx("The invite link could not be verified with Telegram.")}
        </p>
      ) : null}
      {showPromo && !promosQuery.isLoading && !promos.length ? (
        <p className="mt-2 text-xs text-amber-300">
          {tx("Create a promo for this channel in the Promo tab first.")}
        </p>
      ) : null}
    </section>
  );
}
