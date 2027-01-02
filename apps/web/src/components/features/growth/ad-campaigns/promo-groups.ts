import type { Promo } from "@/lib/api";
import { promoTypeKey } from "./promo-type-badge";

/** How a library tab is split: clients by client, «Заливы» by type and then by owner, those without a type by owner. */
export type PromoGrouping = "client" | "type";

export type PromoOwner = { kind: "person" | "channel"; id: string; name: string; photoUrl?: string | null };

export type PromoGroup = {
  id: string;
  type?: string;
  /** Null for the promos that have no owner. */
  owner?: PromoOwner | null;
  promos: Promo[];
  /** Owners inside a type; absent when nobody owns any promo of it. */
  owners?: PromoGroup[];
};

/** Whose creative this is: the client it is made for, otherwise our channel. */
export function promoOwner(promo: Promo): PromoOwner | null {
  if ((promo.isClient || promo.isLeads) && promo.advertiser)
    return { kind: "person", id: promo.advertiser.id, name: promo.advertiser.displayName, photoUrl: promo.advertiser.photoUrl };
  return promo.telegramChannel
    ? { kind: "channel", id: promo.telegramChannel.id, name: promo.telegramChannel.title, photoUrl: promo.telegramChannel.photoUrl }
    : null;
}

/** A client promo may still keep our channel; that channel is not its client. */
const clientOf = (promo: Promo) => promo.advertiser ? promoOwner(promo) : null;

/** By name, and the group without one always last. */
function sorted(groups: Map<string, PromoGroup>, name: (group: PromoGroup) => string | undefined) {
  return [...groups.values()].sort((a, b) => {
    const [left, right] = [name(a), name(b)];
    if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);
    return left.localeCompare(right, "ru");
  });
}

function byOwner(promos: Promo[], prefix: string, ownerOf = promoOwner) {
  const groups = new Map<string, PromoGroup>();
  for (const promo of promos) {
    const owner = ownerOf(promo);
    const id = `${prefix}owner:${owner ? `${owner.kind}:${owner.id}` : ""}`;
    const group = groups.get(id) ?? { id, owner, promos: [] };
    group.promos.push(promo);
    groups.set(id, group);
  }
  return sorted(groups, (group) => group.owner?.name);
}

function byType(promos: Promo[], onlyType?: string) {
  const groups = new Map<string, PromoGroup>();
  const add = (type: string, promo: Promo) => {
    const id = `type:${promoTypeKey(type)}`;
    const group = groups.get(id) ?? { id, type, promos: [] };
    if (!group.promos.includes(promo)) group.promos.push(promo);
    groups.set(id, group);
  };
  // A promo of two types is counted in both: each count answers "how many for this type".
  for (const promo of promos) promo.leadTypes?.forEach((type) => add(type, promo));
  const only = onlyType ? groups.get(`type:${promoTypeKey(onlyType)}`) : undefined;
  const typed = (only ? [only] : sorted(groups, (group) => group.type)).map((group) => {
    const owners = byOwner(group.promos, `${group.id}/`);
    return owners.some((item) => item.owner) ? { ...group, owners } : group;
  });
  return only ? typed : [...typed, ...byOwner(promos.filter((promo) => !promo.leadTypes?.length), "")];
}

export function groupPromos(promos: Promo[], grouping: PromoGrouping, onlyType?: string): PromoGroup[] {
  return grouping === "client" ? byOwner(promos, "", clientOf) : byType(promos, onlyType);
}
