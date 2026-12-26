import { BadRequestException, Logger } from '@nestjs/common';
import type {
  UnsentChanges,
  UnsentEdit,
  UnsentMove,
  UnsentSlotRef,
} from './cross-promotion-unsent-changes';

export type UnsentChangeFailure = UnsentSlotRef & {
  action: 'move' | 'edit';
  error: string;
};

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
};

const TAKEN_OVER = 'The save was taken over by another request';
const MOVE_TIMES_LIMIT = 'MANAGED_POST_MOVE_TIMES_LIMIT';
const logger = new Logger('CrossPromotionUnsentChanges');
const UNCONFIRMED = {
  move: 'Telegram did not confirm the move',
  edit: 'Telegram did not confirm the edit',
};

/**
 * Applies the moves and edits of a save in Telegram, one result per channel.
 * A refusal (or an unclear result) never undoes another channel: the plan
 * records only what was confirmed, and the report names the rest. No raw
 * Telegram text is returned. A publication with a failed edit keeps its
 * stored content in the plan, and a retry edits every channel again.
 */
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
      const response = cause instanceof BadRequestException ? cause.getResponse() : null;
      const limit = action === 'move' && response && typeof response === 'object' &&
        'code' in response && response.code === 'TELEGRAM_POST_INVALID_SCHEDULE' &&
        'params' in response && typeof response.params === 'object' && response.params !== null &&
        'reason' in response.params && response.params.reason === MOVE_TIMES_LIMIT;
      if (limit) logger.warn(`Move refused: ${MOVE_TIMES_LIMIT} post=${slot.managedPostId} channel=${slot.telegramChannelId}`);
      report.failed.push({ ...slot, action, error: limit ? MOVE_TIMES_LIMIT : UNCONFIRMED[action] });
    }
  };
  for (const move of changes.moves)
    await run('move', move, ports.move, report.moved);
  for (const edit of changes.edits)
    await run('edit', edit, ports.edit, report.edited);
  return report;
}
