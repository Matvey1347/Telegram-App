import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';

/** Validates the creative an ad campaign is linked to: it must live in the same
 * workspace. `undefined` = leave unchanged, `null`/blank = unlink. */
export async function resolveCampaignCreativeId(
  prisma: Pick<PrismaService, 'workspaceCreative'>,
  workspaceId: string,
  creativeId: string | null | undefined,
): Promise<string | null | undefined> {
  if (creativeId === undefined) return undefined;
  if (!creativeId?.trim()) return null;
  const creative = await prisma.workspaceCreative.findFirst({
    where: { id: creativeId, workspaceId },
    select: { id: true },
  });
  if (!creative) throw new BadRequestException('Creative not found in this workspace');
  return creative.id;
}
