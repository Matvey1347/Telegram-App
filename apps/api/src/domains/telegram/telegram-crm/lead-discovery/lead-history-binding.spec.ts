import { leadHistoryBindingKey } from './lead-history-binding';
import { leadSource } from './lead.spec-fixtures';

describe('Lead history frozen source and session binding', () => {
  const source = leadSource();
  const account = {
    id: source.accountId!,
    workspaceId: source.workspaceId,
    telegramUserId: '42',
    status: 'connected' as const,
    isActive: true,
    crmSyncEnabled: true,
    apiId: '1',
    apiHashEncrypted: 'fixture',
    apiHashIv: 'fixture-iv',
    apiHashAuthTag: 'fixture-tag',
    sessionEncrypted: 'synthetic-session',
    sessionIv: 'synthetic-iv',
    sessionAuthTag: 'synthetic-tag',
  };

  it('pins binding revision, exact channel, monitoring actor and encrypted session identity', () => {
    const expected = leadHistoryBindingKey(source, account);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    for (const changed of [
      { ...source, bindingRevision: source.bindingRevision + 1 },
      { ...source, channelId: 'different-channel' },
      { ...source, monitoringActorUserId: 'other-actor' },
    ])
      expect(leadHistoryBindingKey(changed, account)).not.toBe(expected);
    for (const changed of [
      { ...account, telegramUserId: '43' },
      { ...account, sessionEncrypted: 'other-synthetic-session' },
      { ...account, apiHashIv: 'other-synthetic-iv' },
    ])
      expect(leadHistoryBindingKey(source, changed)).not.toBe(expected);
  });

  it('rejects an ambiguous identity or a foreign/disconnected account', () => {
    for (const changed of [
      { ...account, telegramUserId: null },
      { ...account, workspaceId: 'foreign' },
      { ...account, crmSyncEnabled: false },
      { ...account, sessionAuthTag: null },
    ])
      expect(() => leadHistoryBindingKey(source, changed)).toThrow(
        'LEAD_HISTORY_ACCOUNT_IDENTITY_UNVERIFIED',
      );
  });
});
