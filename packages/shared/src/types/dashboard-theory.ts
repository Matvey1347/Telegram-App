export type DashboardTheoryOutcome = "SUCCESS" | "FAILURE";

export type DashboardTheoryTest = {
  id: string;
  title: string;
  startedOn: string;
  endedOn: string | null;
  outcome: DashboardTheoryOutcome | null;
};

export type DashboardTheoryTests = {
  canManage: boolean;
  vpTestId?: string;
  tests: DashboardTheoryTest[];
};
