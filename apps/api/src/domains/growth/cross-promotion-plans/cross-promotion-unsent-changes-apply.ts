import type {
  UnsentChanges,
  UnsentEdit,
  UnsentMove,
  UnsentSlotRef,
} from './cross-promotion-unsent-changes';

export type UnsentChangeFailure = UnsentSlotRef & {
  action: 'move' | 'edit';
  error: string;
  /** Why Telegram was never asked, when the cause is known and not a retryable doubt. */
  reason?: 'move-limit';
};

/** The post was already moved too many times: Telegram was not asked, and a retry changes nothing. */
export class MoveLimitRefused extends Error {
  constructor() {
    super('move limit reached');
  }
}

export type UnsentChangesReport = {
  moved: UnsentMove[];
  edited: UnsentEdit[];
  failed: UnsentChangeFailure[];
};

export type UnsentChangePorts = {
  /** Whether the save's claim is still held (a change cannot be undone). */
  held: () => Promise<boolean>;
  /** Asks Telegram to move the post; resolves when the request is accepted. */
  move: (move: UnsentMove) => Promise<void>;
  /** Edits the post in Telegram for this slot. */
  edit: (edit: UnsentEdit) => Promise<void>;
  /** Server log line for a refused change (the cause's message, cut to 200 characters). */
  log?: (line: string) => void;
};

const TAKEN_OVER = 'The save was taken over by another request';
const UNCONFIRMED = {
  move: 'Telegram did not confirm the move',
  edit: 'Telegram did not confirm the edit',
};
const MOVE_LIMIT = 'The post was moved too many times; the moves must settle first';

/**
 * Applies the moves and edits of a save in Telegram, one result per channel.
 * A refusal (or an unclear result) never undoes another channel: the plan
 * records only what was confirmed, and the report names the rest. No raw
 * Telegram text is returned. A publication with a failed edit keeps its
 * stored content in the plan, and a retry edits every channel again.
 */
const describe = (cause: unknown) =>
  cause instanceof Error ? cause.message.slice(0, 200) : 'unknown error';

export async function applyUnsentChanges(
  changes: UnsentChanges,
  ports: UnsentChangePorts,
): Promise<UnsentChangesReport> {
  const report: UnsentChangesReport = { moved: [], edited: [], failed: [] };
  const run = async <T extends UnsentSlotRef>(
    action: 'move' | 'edit',
    slot: T,
    step: (slot: T) => Promise<void>,
    done: T[],
  ) => {
    // Fence: a change cannot be undone, so each one needs the claim still held.
    if (!(await ports.held()))
      return report.failed.push({ ...slot, action, error: TAKEN_OVER });
    try {
      await step(slot);
      done.push(slot);
    } catch (cause) {
      const limited = cause instanceof MoveLimitRefused;
      report.failed.push({
        ...slot,
        action,
        error: limited ? MOVE_LIMIT : UNCONFIRMED[action],
        ...(limited ? { reason: 'move-limit' as const } : {}),
      });
      ports.log?.(
        `Unsent ${action} of post ${slot.managedPostId} refused: ${limited ? 'move-limit' : describe(cause)}`,
      );
    }
  };
  for (const move of changes.moves)
    await run('move', move, ports.move, report.moved);
  for (const edit of changes.edits)
    await run('edit', edit, ports.edit, report.edited);
  return report;
}
