"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { TelegramAdvertiser } from "@telegram-system/shared";
import { CustomSelect, Input } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { uiCopy } from "@/lib/ui-i18n";
import { StepAvatar, StepField } from "@/components/ui/v2/step-parts";
import { useDealText } from "../use-deal-text";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";

function ClientSelectFrame({ label, children }: { label?: string; children: ReactNode }) {
  return label ? <StepField label={label} plain>{children}</StepField> : children;
}

/** A client without a photo: initials in v2, the shared person placeholder in the classic design. */
function ClientAvatar({ name, url }: { name: string; url?: string | null }) {
  return useIsV2()
    ? <StepAvatar name={name} url={url} size="sm" />
    : <TelegramEntityAvatar imageUrl={url} kind="person" size="xs" alt="" />;
}

export function canonicalTelegramUsername(value: string) {
  const username = value.trim().replace(/^@+/, "");
  return /^[a-z\d_]{5,32}$/i.test(username) ? `@${username.toLowerCase()}` : "";
}

export function isValidTelegramUsernameInput(value: string) {
  return Boolean(canonicalTelegramUsername(value));
}

/**
 * Telegram usernames are case-insensitive identity keys. Older imports can
 * contain two CRM rows for the same username, but a picker must never offer
 * two visually indistinguishable clients for one Telegram account.
 */
export function dedupeAdvertisersByTelegramIdentity(
  advertisers: TelegramAdvertiser[],
) {
  const seen = new Set<string>();
  return advertisers.filter((advertiser) => {
    const username = advertiser.telegramUsername
      ?.trim()
      .replace(/^@+/, "")
      .toLowerCase();
    const key = username
      ? `telegram:${username}`
      : `advertiser:${advertiser.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function advertiserContact(advertiser: TelegramAdvertiser) {
  return (
    advertiser.telegramUsername ??
    advertiser.email ??
    advertiser.phone ??
    advertiser.contacts?.find((item) => item.isPrimary)?.value ??
    ""
  );
}

export function CrmClientField(props: {
  contact: string;
  selectedAdvertiserId: string | null;
  selectedClient?: {
    id: string;
    displayName: string;
    telegramUsername?: string | null;
    photoUrl?: string | null;
  } | null;
  onContactChange: (value: string) => void;
  onTelegramChange: (value: string) => void;
  onSelect: (advertiser: TelegramAdvertiser | null) => void;
  onSearchAdvertisers: (query: string) => Promise<TelegramAdvertiser[]>;
  resolveExistingOnNewContact?: boolean;
  allowOtherContactMethods?: boolean;
  /**
   * Only pick one of the saved clients, and the choice may stay empty: no
   * "new client" input and no own caption. `label` is the name of the empty
   * option, the other texts replace the English defaults.
   */
  existingOnly?: {
    emptyLabel: string;
    fieldLabel?: string;
    searchPlaceholder?: string;
    hint?: string;
    searchingLabel?: string;
    loadDefaultClients?: () => Promise<TelegramAdvertiser[]>;
  };
}) {
  const { t, locale } = useDealText();
  const existingOnly = props.existingOnly;
  const loadDefaultClients = existingOnly?.loadDefaultClients;
  const [opened, setOpened] = useState(false);
  const [defaultClients, setDefaultClients] = useState<TelegramAdvertiser[]>();
  const [mode, setMode] = useState<"new" | "existing">(
    props.selectedAdvertiserId || existingOnly ? "existing" : "new",
  );
  const [previousSelectedId, setPreviousSelectedId] = useState(
    props.selectedAdvertiserId,
  );
  const [advertisers, setAdvertisers] = useState<TelegramAdvertiser[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  if (props.selectedAdvertiserId !== previousSelectedId) {
    setPreviousSelectedId(props.selectedAdvertiserId);
    setMode(props.selectedAdvertiserId || existingOnly ? "existing" : "new");
  }

  useEffect(() => {
    if (!opened || !loadDefaultClients) return;
    let active = true;
    void loadDefaultClients()
      .then((items) => {
        if (active) setDefaultClients(dedupeAdvertisersByTelegramIdentity(items));
      })
      .catch(() => {
        if (active) setDefaultClients([]);
      });
    return () => { active = false; };
  }, [opened, loadDefaultClients]);

  const {
    contact,
    onSelect,
    onContactChange,
    onTelegramChange,
    resolveExistingOnNewContact,
    onSearchAdvertisers,
  } = props;
  useEffect(() => {
    const query = search.trim();
    // Do not wake the CRM endpoint merely by opening the selector. A broad
    // list is both slower and capped; client lookup is a search interaction.
    if (mode !== "existing" || query.length < 2) {
      return;
    }
    let active = true;
    const timeout = window.setTimeout(() => {
      setLoading(true);
      void onSearchAdvertisers(query)
        .then((items) => {
          if (!active) return;
          // Keep the selected option available while the next server search
          // is loading or when its result no longer contains that client.
          setAdvertisers((current) => {
            const selected = current.find(
              (item) => item.id === props.selectedAdvertiserId,
            );
            const next =
              selected && !items.some((item) => item.id === selected.id)
                ? [selected, ...items]
                : items;
            return dedupeAdvertisersByTelegramIdentity(next);
          });
        })
        .catch(() => {
          if (active) setAdvertisers([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [mode, onSearchAdvertisers, props.selectedAdvertiserId, search]);

  useEffect(() => {
    const username = canonicalTelegramUsername(contact);
    if (
      !resolveExistingOnNewContact ||
      mode !== "new" ||
      !username
    ) {
      return;
    }
    let active = true;
    const timeout = window.setTimeout(() => {
      void onSearchAdvertisers(username.slice(1))
        .then((items) => {
          if (!active) return;
          const match = dedupeAdvertisersByTelegramIdentity(items).find(
            (advertiser) =>
              canonicalTelegramUsername(advertiser.telegramUsername ?? "") ===
              username,
          );
          if (!match) return;
          onSelect(match);
          onContactChange(advertiserContact(match));
          onTelegramChange(username);
          setAdvertisers((current) =>
            dedupeAdvertisersByTelegramIdentity([
              match,
              ...current.filter((item) => item.id !== match.id),
            ]),
          );
          setSearch(username.slice(1));
          setMode("existing");
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [
    mode,
    onSearchAdvertisers,
    contact,
    onContactChange,
    onSelect,
    onTelegramChange,
    resolveExistingOnNewContact,
  ]);

  const invalidUsername =
    mode === "new" &&
    Boolean(props.contact.trim()) &&
    !isValidTelegramUsernameInput(props.contact);
  const showingDefaults = Boolean(loadDefaultClients) && search.trim().length < 2;
  const isSearchingClients = showingDefaults
    ? opened && defaultClients === undefined
    : loading && mode === "existing" && search.trim().length >= 2;
  const selectedClient =
    props.selectedClient &&
    props.selectedClient.id === props.selectedAdvertiserId
      ? props.selectedClient
      : null;
  const visibleClients = showingDefaults ? defaultClients ?? [] : advertisers;
  const clientOptions = [
    ...(existingOnly ? [{ value: "", label: existingOnly.emptyLabel }] : []),
    ...(selectedClient
      ? [
          {
            value: selectedClient.id,
            label: selectedClient.displayName,
            meta:
              selectedClient.telegramUsername ??
              (existingOnly ? undefined : t("dealCard.client.existing")),
            icon: (
              <ClientAvatar name={selectedClient.displayName} url={selectedClient.photoUrl} />
            ),
          },
        ]
      : []),
    ...visibleClients
      .filter((advertiser) => advertiser.id !== selectedClient?.id)
      .map((advertiser) => ({
        value: advertiser.id,
        label: advertiser.displayName,
        meta:
          advertiser.telegramUsername ||
          advertiser.email ||
          advertiser.phone ||
          t("dealCard.client.sales", { count: advertiser.totalSalesCount }),
        // CRM search results deliberately do not carry Telegram photo URLs.
        icon: <ClientAvatar name={advertiser.displayName} />,
      })),
  ];

  return (
    <div className="min-w-0 space-y-1 text-sm">
      <div
        className={existingOnly ? "hidden" : "flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [&_[role=group]]:max-w-full [&_[role=group]]:shrink [&_[role=group]>button]:min-w-0 [&_[role=group]>button]:whitespace-normal"}
      >
        <span className="text-sm text-neutral-300">{t("dealCard.client.title")}</span>
        <SegmentedControl
          value={mode}
          ariaLabel={t("dealCard.client.source")}
          options={[
            { value: "new", label: t("dealCard.client.new") },
            { value: "existing", label: t("dealCard.client.existing") },
          ]}
          onChange={(next) => {
            setMode(next);
            props.onSelect(null);
            props.onContactChange("");
            props.onTelegramChange("");
          }}
        />
      </div>
      <div className="[&>div>button]:h-[42px] [&>div>button]:min-h-0">
        {mode === "new" ? (
          <Input
            className="h-[42px]"
            aria-label={props.allowOtherContactMethods ? t("dealCard.client.contact") : t("dealCard.client.username")}
            value={props.contact}
            onChange={(event) => {
              const value = event.target.value;
              props.onContactChange(value);
              props.onTelegramChange(canonicalTelegramUsername(value));
              props.onSelect(null);
            }}
            placeholder={props.allowOtherContactMethods ? t("dealCard.client.contactPlaceholder") : t("dealCard.client.usernamePlaceholder")}
          />
        ) : (
          <ClientSelectFrame label={existingOnly?.fieldLabel}><CustomSelect
            value={props.selectedAdvertiserId ?? ""}
            ariaLabel={existingOnly?.fieldLabel ? `${existingOnly.fieldLabel}: ${clientOptions.find((option) => option.value === (props.selectedAdvertiserId ?? ""))?.label ?? existingOnly.emptyLabel}` : undefined}
            placeholder={
              existingOnly
                ? existingOnly.emptyLabel
                : isSearchingClients
                  ? t("dealCard.client.loading")
                  : search.trim().length < 2
                    ? t("dealCard.client.typeMore")
                    : t("dealCard.client.select")
            }
            options={clientOptions}
            loading={isSearchingClients}
            loadingLabel={existingOnly?.searchingLabel ?? t("dealCard.client.searching")}
            onOpen={loadDefaultClients ? () => setOpened(true) : undefined}
            onSearchChange={setSearch}
            emptyLabel={
              locale
                ? !showingDefaults && search.trim().length < 2
                  ? t("dealCard.client.typeMore")
                  : uiCopy(locale).noOptions
                : undefined
            }
            searchPlaceholder={
              existingOnly?.searchPlaceholder ?? t("dealCard.client.search")
            }
            onChange={(id) => {
              if (!id) {
                props.onSelect(null);
                return;
              }
              if (id === selectedClient?.id) {
                props.onSelect({
                  id: selectedClient.id,
                  displayName: selectedClient.displayName,
                  telegramUsername: selectedClient.telegramUsername ?? null,
                } as TelegramAdvertiser);
                return;
              }
              const advertiser = visibleClients.find((item) => item.id === id);
              if (!advertiser) return;
              const contact = advertiserContact(advertiser);
              props.onSelect(advertiser);
              props.onContactChange(contact);
              props.onTelegramChange(
                canonicalTelegramUsername(advertiser.telegramUsername ?? ""),
              );
            }}
          /></ClientSelectFrame>
        )}
      </div>
      {existingOnly?.hint ? (
        <p className="text-xs text-neutral-500">{existingOnly.hint}</p>
      ) : null}
      {invalidUsername ? (
        <p className="text-xs text-red-400">
          {t("dealCard.client.invalid")}
        </p>
      ) : null}
    </div>
  );
}
