import { IconAvatar } from "@/components/icons/icon-avatar";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";

export const promoTypeKey = (name: string) => name.trim().toLocaleLowerCase("ru");

export const findPromoType = (catalog: readonly PromoLeadType[] | undefined, name: string) =>
  catalog?.find((item) => promoTypeKey(item.name) === promoTypeKey(name));

const NO_COLOR = "#525252";

/**
 * The one look of a promo type everywhere: its color as the whole background,
 * white text and its emoji. Inline colors, because both designs remap the palette.
 */
export function PromoTypeBadge({ name, type, className = "" }: {
  name: string;
  /** The catalog entry; a type the catalog does not know yet is gray. */
  type?: PromoLeadType;
  className?: string;
}) {
  return <span
    data-promo-type={name}
    className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold leading-5 ${className}`}
    style={{ backgroundColor: type?.color || NO_COLOR, color: "#ffffff", textShadow: "0 1px 1px rgb(0 0 0 / 0.35)" }}
  >
    {type?.iconPresentation && <span aria-hidden className="inline-flex shrink-0"><IconAvatar icon={type.iconPresentation} size="xs" decorative plain /></span>}
    <span className="truncate">{name}</span>
  </span>;
}
