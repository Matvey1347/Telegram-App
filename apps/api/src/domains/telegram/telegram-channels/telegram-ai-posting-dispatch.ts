import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { usesAutopilotStockOnly } from './telegram-ai-posting-autopilot-policy';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';

/** The run and the exact lease a paid automatic request belongs to. */
export type TelegramAiPostingAutopilotLease = { runId: string; leaseOwner: string };

/**
 * Locks the settings row and requires this run's own live lease. A takeover updates the same row, so it
 * either waits for the caller's transaction or makes the previous owner stop here.
 */
export async function lockOrdinaryAutopilotLease(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  workspaceId: string,
  channelId: string,
  leaseOwner: string,
) {
  const [active] = await tx.$queryRaw<Array<{ configuration: unknown }>>`
    SELECT "configuration" FROM "TelegramAiPostingSettings"
    WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" = ${channelId}
      AND "autopilotEnabled" AND "autopilotLeaseOwner" = ${leaseOwner}
      AND "autopilotLeaseExpiresAt" > timezone('UTC', clock_timestamp())
    FOR SHARE`;
  if (!active || usesAutopilotStockOnly(active.configuration))
    throw new TelegramAiPostingRunStopped();
}

export async function dispatchOrdinaryAutopilotRequest<T>(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  leaseOwner: string,
  send: () => Promise<T>,
): Promise<T> {
  const dispatched = await prisma.$transaction(async (tx) => {
    // Settings writes lock this row before changing the flag. Keep the shared
    // lock through request initiation, then release it before awaiting the response.
    await lockOrdinaryAutopilotLease(tx, workspaceId, channelId, leaseOwner);
    return {
      response: send().then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      ),
    };
  });
  const result = await dispatched.response;
  if (!result.ok) throw result.error;
  return result.value;
}
