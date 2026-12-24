import type { PaginatedResponse } from "../pagination";

export type AdPlacementObservationItem = {
  id: string;
  source: "PUBLIC_FORWARD" | "SEARCH" | "MANUAL_LINK";
  observedChannelTgId: string;
  observedChannelTitle: string | null;
  observedChannelUsername: string | null;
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

export type AdPlacementCheckPayload = {
  /** Extra partner channels: @username, t.me link or -100… channel id. */
  channels?: string[];
};

export type AdPlacementCheckResult = {
  /** Only recent posts of the listed channels are read. */
  coverage: "UNKNOWN";
  channels: Array<{
    channel: string;
    /** SKIPPED: not read in this check (channel limit, time budget, flood wait). */
    status: "CHECKED" | "PARTIAL" | "UNAVAILABLE" | "SKIPPED";
    found: number;
  }>;
};
