import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PublicationSlotOccupiedError } from './telegram-managed-post-publication-slot';

export function classifyAutopilotError(error: unknown) {
  const response = error instanceof HttpException ? error.getResponse() : null;
  const responseCode = response && typeof response === 'object' && 'code' in response
    ? response.code : null;
  const candidate = typeof responseCode === 'string' ? responseCode
    : error instanceof Error ? error.message : '';
  if (/BUDGET|QUOTA|LIMIT/i.test(candidate)) return 'AI_BUDGET_OR_QUOTA';
  if (/AI_GATEWAY|AI_API|AI_AUTOMATIC_DISABLED|AI_DISABLED|AI_CAPACITY_EXHAUSTED|BAD_GATEWAY|TIMEOUT/i.test(candidate))
    return 'AI_API_UNAVAILABLE';
  if (/IMAGE/i.test(candidate)) return 'IMAGE_GENERATION_FAILED';
  if (/GENERATION|TEXT|CAPTION|REVIEW|TOPIC|AI_POSTING_NO_DRAFTS/i.test(candidate))
    return 'GENERATION_FAILED';
  if (/TELEGRAM|PUBLISH/i.test(candidate)) return 'PUBLICATION_FAILED';
  if (/PLANNER|SLOT|SCHEDULE/i.test(candidate)) return 'PLANNING_FAILED';
  return 'AUTOPILOT_STAGE_FAILED';
}

export class CoordinatedScheduleRetry extends Error {
  constructor(
    readonly code: 'SLOT_CONFLICT' | 'DRAFT_CHANGED' | 'SCHEDULE_DB_BUSY',
  ) {
    super(code);
  }
}

/** Only guards that rejected before the new schedule was admitted can reopen it. */
export function coordinatedScheduleRetry(error: unknown, viaBot: boolean) {
  if (error instanceof PublicationSlotOccupiedError)
    return new CoordinatedScheduleRetry('SLOT_CONFLICT');
  if (error instanceof HttpException && error.getStatus() === 400) {
    const response = error.getResponse();
    if (
      response &&
      typeof response === 'object' &&
      'code' in response &&
      response.code === 'TELEGRAM_POST_CHANGED_DURING_SCHEDULING'
    )
      return new CoordinatedScheduleRetry('DRAFT_CHANGED');
  }
  // Bot-only scheduling has no remote send. A pool acquisition timeout cannot
  // have started its local admission transaction. Native projection may follow a send.
  if (
    viaBot &&
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2024'
  )
    return new CoordinatedScheduleRetry('SCHEDULE_DB_BUSY');
  return null;
}
