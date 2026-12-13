import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlan,
  CrossPromotionPublicationChannelMove,
} from "@telegram-system/shared";

/** The API refuses a target not more than this far ahead (400). */
export const PUBLICATION_MOVE_MIN_LEAD_MS = 10 * 60 * 1000;

export type MovablePublication = {
  id: string;
  /** The time the publication shows now (the same for every channel). */
  from: string;
};

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/**
 * The one time all placements share. The API moves only the channels that
 * show `from`, so a publication whose channels differ is not offered.
 */
function sharedTime(placements: CrossPromotionChannelPlacementInput[]) {
  const first = placements[0]?.scheduledAt;
  return first &&
    placements.every(({ scheduledAt }) => seconds(scheduledAt) === seconds(first))
    ? first
    : null;
}

/** False for a local time that does not exist (spring-forward gap). */
export function localTimeExists(target: Date, time: string, timezone: string) {
  const shown = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(target);
  const [hours = "", minutes = ""] = time.split(":");
  return shown === `${hours.padStart(2, "0")}:${minutes}`;
}

/** Own-channel publications that are still far enough in the future to move. */
export function movablePublications(
  plan: CrossPromotionPlan,
  now: number,
): MovablePublication[] {
  if (plan.status !== "SCHEDULED" && plan.status !== "ACTIVE") return [];
  const publications = plan.publicationPost.publisherPublications ?? [];
  return publications.flatMap((publication) => {
    const from = sharedTime(publication.placements);
    return from && Date.parse(from) - now > PUBLICATION_MOVE_MIN_LEAD_MS
      ? [{ id: publication.id, from }]
      : [];
  });
}

/** A message for a target the API would refuse, or null when it may be sent. */
export function publicationMoveTargetError(
  from: string,
  to: Date | null,
  now: number,
) {
  if (!to) return "Choose a date and time.";
  if (to.getTime() - now <= PUBLICATION_MOVE_MIN_LEAD_MS) {
    return "Choose a time more than ten minutes ahead.";
  }
  if (Math.floor(to.getTime() / 1000) === Math.floor(Date.parse(from) / 1000)) {
    return "This is the current time.";
  }
  return null;
}

/** Channels Telegram refused or has not yet confirmed, for the result note. */
export function publicationMoveProblems(
  channels: CrossPromotionPublicationChannelMove[],
) {
  return {
    refused: channels.filter(({ state }) => state === "REFUSED"),
    pending: channels.filter(({ state }) => state === "PENDING"),
  };
}
