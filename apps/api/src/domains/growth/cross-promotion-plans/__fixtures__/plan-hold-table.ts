type HoldRow = { id: string; planId: string; heldUntil: Date };
type HoldWhere = {
  id?: string;
  planId?: string;
  heldUntil?: { lt?: Date; gte?: Date };
};

/**
 * In-memory stand-in for the plan hold table and for the row lock of a plan.
 * `workspaceOf` names the workspace of a plan that exists.
 */
export function planHoldTable(
  workspaceOf: (planId: string) => string | undefined,
) {
  const rows: HoldRow[] = [];
  /** What the service did, in order. */
  const events: string[] = [];
  let sequence = 0;
  const matches = (where: HoldWhere) => (row: HoldRow) =>
    (where.id === undefined || row.id === where.id) &&
    (where.planId === undefined || row.planId === where.planId) &&
    (!where.heldUntil?.lt || row.heldUntil < where.heldUntil.lt) &&
    (!where.heldUntil?.gte || row.heldUntil >= where.heldUntil.gte);
  const prisma = {
    crossPromotionPlanHold: {
      create: ({ data }: { data: Omit<HoldRow, 'id'> }) => {
        const row = { id: `hold-${(sequence += 1)}`, ...data };
        rows.push(row);
        events.push(`mark ${row.planId}`);
        return Promise.resolve({ id: row.id });
      },
      deleteMany: jest.fn(({ where }: { where: HoldWhere }) => {
        const gone = rows.filter(matches(where));
        gone.forEach((row) => rows.splice(rows.indexOf(row), 1));
        return Promise.resolve({ count: gone.length });
      }),
      updateMany: jest.fn(
        ({ where, data }: { where: HoldWhere; data: Partial<HoldRow> }) => {
          const found = rows.filter(matches(where));
          found.forEach((row) => Object.assign(row, data));
          return Promise.resolve({ count: found.length });
        },
      ),
      findFirst: ({ where }: { where: HoldWhere }) =>
        Promise.resolve(rows.find(matches(where)) ?? null),
    },
    /** The only raw query: the row lock of the plan. */
    $queryRaw: (_sql: unknown, planId: string, workspaceId: string) => {
      events.push(`lock ${planId}`);
      return Promise.resolve(
        workspaceOf(planId) === workspaceId ? [{ id: planId }] : [],
      );
    },
    $transaction: <T>(run: (tx: unknown) => Promise<T>): Promise<T> =>
      run(prisma),
  };
  return { rows, events, prisma };
}
