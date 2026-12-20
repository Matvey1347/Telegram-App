import type { PaginatedResponse } from "../pagination";

export type AdPlacementObservationItem = {
  id: string;
  source: "PUBLIC_FORWARD" | "SEARCH" | "MANUAL_LINK";
  observedChannelTgId: string;
  observedMessageId: number;
  messageDate: string | null;
  firstObservedAt: string;
  lastObservedAt: string;
  availability: "AVAILABLE" | "UNAVAILABLE";
};

export type AdPlacementObservations = PaginatedResponse<AdPlacementObservationItem> & {
  /** Pagination counts saved evidence only. Other placements may exist. */
  coverage: "UNKNOWN";
};
