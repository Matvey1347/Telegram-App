import type { ResolvedEmoji } from "@/lib/api";

/**
 * Shared `<option>` icon metadata read by the shared `Select`
 * (`data-icon-url|emoji|fallback`). Spread the result onto an `<option>`.
 */
export type OptionIconProps = {
  "data-icon-url": string | undefined;
  "data-icon-emoji": string | undefined;
  "data-icon-fallback": string;
};

/** Icon metadata from a resolved emoji/image presentation (accounts, categories, members). */
export function presentationOptionIcon(
  fallback: string,
  presentation?: ResolvedEmoji | null,
): OptionIconProps {
  return {
    "data-icon-url": presentation?.type === "image" ? presentation.url : undefined,
    "data-icon-emoji":
      presentation?.type === "unicode" ? presentation.value : undefined,
    "data-icon-fallback": fallback,
  };
}

/** Account / category style entity: `iconPresentation` + `name`. */
export function entityOptionIcon(item: {
  name: string;
  iconPresentation?: ResolvedEmoji | null;
}): OptionIconProps {
  return presentationOptionIcon(item.name, item.iconPresentation);
}

/** Workspace member: `avatarPresentation` + `user.name`. */
export function memberOptionIcon(member: {
  user: { name: string };
  avatarPresentation?: ResolvedEmoji | null;
}): OptionIconProps {
  return presentationOptionIcon(member.user.name, member.avatarPresentation);
}

/** Telegram channel: photo URL + title. */
export function channelOptionIcon(channel: {
  title: string;
  photoUrl?: string | null;
}): OptionIconProps {
  return {
    "data-icon-url": channel.photoUrl ?? undefined,
    "data-icon-emoji": undefined,
    "data-icon-fallback": channel.title,
  };
}
