import { AiDeploymentConfig } from './ai-deployment-config.service';

function deploymentConfig(values: Record<string, string | undefined>) {
  return new AiDeploymentConfig({
    get: (key: string) => values[key],
  } as never);
}

describe('AI deployment usage source', () => {
  it('runs the posting autopilot locally only with explicit opt-in', () => {
    expect(deploymentConfig({ NODE_ENV: 'development' }).postingAutopilotEnabled).toBe(false);
    expect(deploymentConfig({ NODE_ENV: 'development', INTERNAL_AI_LOCAL_AUTOPILOT: 'true' }).postingAutopilotEnabled).toBe(true);
    expect(deploymentConfig({ NODE_ENV: 'production' }).postingAutopilotEnabled).toBe(true);
  });

  it('binds the elevated allocation to one workspace, batch and allowlisted channels before expiry', () => {
    const batchId = '01234567-89ab-4def-8123-456789abcdef';
    const approval = deploymentConfig({
      INTERNAL_AI_APPROVED_18_DOLLAR_BATCH: JSON.stringify({
        workspaceId: 'approved', batchId, dailyChannelId: 'daily', womenChannelId: 'women',
        expiresAt: '2026-12-22T00:00:00.000Z',
      }),
    });
    const now = new Date('2026-12-21T18:00:00.000Z');
    expect(approval.cappedBatchApproval('approved', batchId, 'daily', now)).toBe('DAILY_MEDIA_BLOCKED');
    expect(approval.cappedBatchApproval('approved', batchId, 'women', now)).toBe('APPROVED_18_USD');
    expect(approval.cappedBatchApproval('approved', batchId, 'women', new Date('2026-12-20'))).toBe('DENIED');
    expect(approval.cappedBatchApproval('other', batchId, 'daily', now)).toBe('STANDARD');
    expect(approval.cappedBatchApproval('approved', batchId, 'other', now)).toBe('DENIED');
    expect(approval.cappedBatchApproval('approved', batchId, 'daily', new Date('2026-12-22'))).toBe('DENIED');
  });

  it('marks Railway production usage as production without NODE_ENV', () => {
    expect(
      deploymentConfig({ RAILWAY_ENVIRONMENT_NAME: 'production' }).usageSource,
    ).toBe('PRODUCTION');
  });

  it('marks explicit Node production usage as production', () => {
    expect(deploymentConfig({ NODE_ENV: 'production' }).usageSource).toBe(
      'PRODUCTION',
    );
  });

  it('marks local and preview usage as unsynced', () => {
    expect(deploymentConfig({ NODE_ENV: 'development' }).usageSource).toBe(
      'LOCAL_UNSYNCED',
    );
    expect(
      deploymentConfig({ RAILWAY_ENVIRONMENT_NAME: 'staging' }).usageSource,
    ).toBe('LOCAL_UNSYNCED');
  });
});
