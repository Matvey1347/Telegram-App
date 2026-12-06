import type { PrismaService } from '../../../../prisma/prisma.service';
import type { TelegramCrmRuntimeManager } from '../telegram-crm-runtime-manager.service';
import { TelegramLeadHistoryJobService } from './lead-history-job.service';
import type { TelegramLeadPolicy } from './lead-policy.service';
import { leadSource } from './lead.spec-fixtures';
import { HISTORY_RUNNING, HISTORY_PAUSING } from './lead-history-status';

describe('scoped historical collection read model', () => {
  const source = leadSource();
  function fixture() {
    const jobs = { findUnique: jest.fn().mockResolvedValue(null) };
    const policy = { source: jest.fn().mockResolvedValue(source) };
    const service = new TelegramLeadHistoryJobService(
      { telegramLeadHistoryJob: jobs } as unknown as PrismaService,
      policy as unknown as TelegramLeadPolicy,
      {} as TelegramCrmRuntimeManager,
    );
    return { jobs, policy, service };
  }
  it('returns null before a source has a job and checks workspace access', async () => {
    const h = fixture();
    expect(await h.service.status('user', 'source')).toBeNull();
    expect(h.policy.source).toHaveBeenCalledWith('user', 'source', 'view');
    expect(h.jobs.findUnique).toHaveBeenCalledWith({
      where: {
        sourceId_workspaceId: { sourceId: 'source', workspaceId: 'workspace' },
      },
    });
  });
  it.each([
    [HISTORY_RUNNING, 'RUNNING'],
    [HISTORY_PAUSING, 'PAUSING'],
  ])(
    'maps internal fenced status %s to the public contract',
    async (status, expected) => {
      const h = fixture();
      h.jobs.findUnique.mockResolvedValue({
        sourceId: 'source',
        status,
        generationId: 'fixture-generation',
        cutoffAt: new Date(),
        pages: 2,
        received: 50,
        hasGaps: false,
        lastErrorCode: null,
        startedAt: new Date(),
        completedAt: null,
      });
      expect(await h.service.status('user', 'source')).toMatchObject({
        status: expected,
        generationId: 'fixture-generation',
        pages: 2,
        received: 50,
        phase: 'HISTORY_COLLECTION_ONLY',
      });
    },
  );
});
