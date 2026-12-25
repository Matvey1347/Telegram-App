/** Things on the "Today" screen that wait for a person. Only what the member may see. */
export type DashboardTodo =
  | {
      kind: "UNPAID";
      saleId: string;
      title: string;
      /** The deal is paid per request ("leads"), not per placement. */
      leads: boolean;
      /** Left to receive; null while no amount was agreed. */
      amount: string | null;
      currency: string;
      partlyPaid: boolean;
      at: string | null;
    }
  /** The person chose "add the post later" for this many placements of the sale and has not added one; `at` is the nearest. */
  | { kind: "AD_WITHOUT_POST"; saleId: string; title: string; placements: number; at: string }
  /** `at` is null while the draft has no date yet. */
  | { kind: "VP_WITHOUT_POST"; id: string; folder: boolean; title: string; at: string | null }
  /** Sent to the System Bot, no channel chosen there yet. */
  | { kind: "BOT_POST"; id: string; text: string };

/** `total` counts every item, `items` may be cut for a very long list of debts. */
export type DashboardTodos = { items: DashboardTodo[]; total: number };
