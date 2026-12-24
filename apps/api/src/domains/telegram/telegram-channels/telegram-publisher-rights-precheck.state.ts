import { Injectable } from '@nestjs/common';

/**
 * Process memory of the bot-rights pre-check. It lives apart from the service
 * because the service is request scoped through channel access, so the
 * scheduler resolves a new instance for every deadline read and every run.
 */
@Injectable()
export class TelegramPublisherRightsPrecheckState {
  /** Back-off per channel after a check that could not be completed. */
  readonly retryAt = new Map<string, number>();
  /** Posts evaluated against current rights, with the time they were seen at. */
  readonly handledPosts = new Map<string, number>();
}
