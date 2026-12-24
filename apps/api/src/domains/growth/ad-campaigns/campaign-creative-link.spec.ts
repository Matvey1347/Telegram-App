import { BadRequestException } from '@nestjs/common';
import { resolveCampaignCreativeId } from './campaign-creative-link';

const prisma = (found: unknown) => ({ workspaceCreative: { findFirst: jest.fn().mockResolvedValue(found) } });

describe('resolveCampaignCreativeId', () => {
  it('leaves the link unchanged when not sent and unlinks on null or blank', async () => {
    const p = prisma(null);
    expect(await resolveCampaignCreativeId(p as never, 'w', undefined)).toBeUndefined();
    expect(await resolveCampaignCreativeId(p as never, 'w', null)).toBeNull();
    expect(await resolveCampaignCreativeId(p as never, 'w', ' ')).toBeNull();
    expect(p.workspaceCreative.findFirst).not.toHaveBeenCalled();
  });
  it('accepts a creative of the same workspace only', async () => {
    const p = prisma({ id: 'c1' });
    expect(await resolveCampaignCreativeId(p as never, 'w', 'c1')).toBe('c1');
    expect(p.workspaceCreative.findFirst).toHaveBeenCalledWith({ where: { id: 'c1', workspaceId: 'w' }, select: { id: true } });
    await expect(resolveCampaignCreativeId(prisma(null) as never, 'w', 'other')).rejects.toBeInstanceOf(BadRequestException);
  });
});
