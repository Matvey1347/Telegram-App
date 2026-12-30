import { Injectable } from '@nestjs/common';
import type { CrmInitialSyncResult } from '@telegram-system/shared';

/** Shares in-flight imports across Nest request contexts. */
@Injectable()
export class TelegramCrmInitialSyncRuns {
  readonly running = new Map<string, Promise<CrmInitialSyncResult>>();
}
