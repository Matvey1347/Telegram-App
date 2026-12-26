/** Metrics of one channel inside a window that starts when it reached the sample. */
export type DashboardIntakeWindow = {
  /** The window is over (its end is not in the future). */
  complete: boolean;
  /** Own posts published in the window. */
  posts: number;
  /** Sum of views of those posts; null when no post has a measurement. */
  views: number | null;
  /** Sum of reactions of those posts; null when never synced. */
  reactions: number | null;
  /** Admitted subscribers (first `sample` of them) who left within the window. */
  left: number;
  /** Cohort members counted in this window (first `sample` admissions, fewer while not full). */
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
  /** Admitted through invite links so far (not capped by the sample). */
  admitted: number;
  /** Moment of the sample-th admission; null until the sample is full. */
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
