/** Metrics of one channel inside a window that starts at its first admission. */
export type DashboardIntakeWindow = {
  /** The window is over (its end is not in the future). */
  complete: boolean;
  /** Own posts published in the window. */
  posts: number;
  /** Sum of views of those posts; null when no post has a measurement. */
  views: number | null;
  /** Sum of reactions of those posts; null when never synced. */
  reactions: number | null;
  /** Accepted subscribers (all admitted since the start, up to the window end) who left within the window. */
  left: number;
  /** All admitted since the start who were accepted by the window end. */
  accepted: number;
  /** Cohort members still subscribed at the window end (accepted - left). */
  remaining: number;
  /** Left in the window among everyone who joined through the channel's recorded invite links (not all subscribers). */
  totalLeft: number;
};

export type DashboardIntakeChannel = {
  id: string;
  title: string;
  avatarPresentation: { type: "image"; id: string; url: string; name: string } | null;
  /** All admitted through invite links since the start (the cohort; not capped by the sample). */
  admitted: number;
  /** Moment of the sample-th admission, for information only; windows never use it. */
  reachedAt: string | null;
  /** Moment of the first admission; windows start here. */
  firstAt: string | null;
  /** False while far fewer than half of the sample are recorded: the journal is not fully read, the counts are partial and are no totals. */
  dataComplete: boolean;
  day1: DashboardIntakeWindow | null;
  day2: DashboardIntakeWindow | null;
  day3: DashboardIntakeWindow | null;
  week: DashboardIntakeWindow | null;
};

export type DashboardIntakeTest = {
  sample: number;
  /** UTC moment from which admissions count. */
  since: string;
  /** Test start = when every test channel has its first admission; null until then. */
  startedAt: string | null;
  channels: DashboardIntakeChannel[];
  /** Configured channel names with no matching channel in the workspace. */
  missing: string[];
};

/** One window of the admission table; `joined` = `left` + `remaining`. */
export type DashboardIntakeTableWindow = {
  /** The window is over: its figures no longer change. */
  complete: boolean;
  joined: number;
  left: number;
  remaining: number;
};

export type DashboardIntakeTableRow = {
  id: string;
  title: string;
  photoUrl: string | null;
  /** The windows start at the first admission; null until the channel has one. */
  firstAt: string | null;
  /** Null while the channel has no recorded admission: unknown, not zero. */
  windows: Record<"24" | "48" | "72", DashboardIntakeTableWindow> | null;
};

/** Admissions of every own channel since the start of the test. */
export type DashboardIntakeTable = {
  /** UTC moment from which admissions count. */
  since: string;
  rows: DashboardIntakeTableRow[];
};
