import { useState } from "react";
import { suggestEmoji } from "@consumer-finance/web/lib/emoji-suggest";

/**
 * Icon source for a create form: follows the typed name until the user picks an
 * icon themselves (including "remove"), then never overwrites that choice.
 * Pass `auto: false` for edit forms so an existing icon is left alone.
 */
export function useAutoEmoji<T extends string | null | undefined>(
  name: string,
  { auto, initial }: { auto: boolean; initial: T },
) {
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const suggested = auto ? suggestEmoji(name) : null;
  const source = picked !== undefined ? picked : (suggested ?? initial);
  return [source, setPicked] as const;
}
