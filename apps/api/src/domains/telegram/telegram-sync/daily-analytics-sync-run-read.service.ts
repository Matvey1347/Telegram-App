import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class DailyAnalyticsSyncRunReadService {
  constructor(private readonly prisma: PrismaService) {}

  lastRun(workspaceId: string) {
    return this.prisma.dailyAnalyticsSyncRun.findFirst({
      where: { workspaceId },
      orderBy: { startedAt: 'desc' },
    });
  }

  runs(workspaceId: string, limit?: string) {
    const parsed =
      typeof limit === 'string' && limit.trim() ? Number(limit) : 20;
    const safeLimit = Number.isFinite(parsed)
      ? Math.max(1, Math.min(100, Math.trunc(parsed)))
      : 20;
    return this.prisma.dailyAnalyticsSyncRun.findMany({
      where: { workspaceId },
      orderBy: { startedAt: 'desc' },
      take: safeLimit,
    });
  }
}
