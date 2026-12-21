import type { PrismaService } from '../../../prisma/prisma.service';
import { usesAutopilotStockOnly } from './telegram-ai-posting-autopilot-policy';
import { TelegramAiPostingRunStopped } from './telegram-ai-posting-progress';

export async function dispatchOrdinaryAutopilotRequest<T>(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  send: () => Promise<T>,
): Promise<T> {
  const dispatched = await prisma.$transaction(async (tx) => {
    // Settings writes lock this row before changing the flag. Keep the shared
    // lock through request initiation, then release it before awaiting the response.
    const [active] = await tx.$queryRaw<Array<{ configuration: unknown }>>`
      SELECT "configuration" FROM "TelegramAiPostingSettings"
      WHERE "workspaceId" = ${workspaceId} AND "telegramChannelId" = ${channelId}
        AND "autopilotEnabled" AND "autopilotLeaseExpiresAt" > timezone('UTC', clock_timestamp())
      FOR SHARE`;
    if (!active || usesAutopilotStockOnly(active.configuration))
      throw new TelegramAiPostingRunStopped();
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
