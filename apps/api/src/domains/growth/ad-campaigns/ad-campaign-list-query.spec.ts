import {
  buildAdCampaignCostCandidatesQuery,
  buildAdCampaignListWhere,
  buildAdCampaignPageIdQuery,
} from './ad-campaign-list-query';

describe('ad campaign server list query', () => {
  it.each([
    'date_desc',
    'date_asc',
    'joined_desc',
    'joined_asc',
  ] as const)('builds a bounded globally ordered page for %s', (sort) => {
    const query = buildAdCampaignPageIdQuery(
      'workspace-1',
      {
        search: 'source title',
        dateFrom: '2026-08-01',
        dateTo: '2026-08-31',
        sort,
      },
      50,
      50,
    );
    const sql = query.strings.join('?');

    expect(sql).toContain(
      'COALESCE(campaign."placementDate", campaign."startedAt", campaign."createdAt")',
    );
    expect(sql).toContain('"AdCampaignTelegramChannelPlacement"');
    expect(sql).toContain('"AdHypothesisCampaign"');
    expect(sql).toContain('OFFSET');
    expect(sql).toContain('LIMIT');
    expect(query.values).toEqual(
      expect.arrayContaining(['workspace-1', '%source title%', 50]),
    );
  });

  it('keeps the workspace and search scope while selecting only dated cost inputs', () => {
    const query = buildAdCampaignCostCandidatesQuery('workspace-1', {
      search: 'source title',
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
    });
    expect(query.sql).toContain(
      'campaign."placementDate", campaign."startedAt", campaign."createdAt"',
    );
    expect(query.sql).toContain('"AdHypothesisCampaign"');
    expect(query.sql).not.toContain('priceInPrimaryCurrency');
    expect(query.values).toEqual(expect.arrayContaining(['workspace-1', '%source title%']));
  });

  it.each([
    ['joined_desc', 'DESC'],
    ['joined_asc', 'ASC'],
  ] as const)(
    'sorts materialized invite windows %s with one bounded scalar aggregate',
    (sort, direction) => {
      const query = buildAdCampaignPageIdQuery('workspace-1', { sort }, 0, 50);
      const sql = query.strings.join('?');

      expect(sql).toContain(
        'WHEN COUNT(*) = 0 THEN campaign."joinedCount"',
      );
      expect(sql).toContain(
        'COUNT(*) FILTER (WHERE w."id" IS NOT NULL AND w."joinedCount" IS NULL) > 0 THEN NULL',
      );
      expect(sql).toContain(
        'SUM(LEAST(CASE WHEN w."id" IS NULL THEN link."joinedCount" ELSE w."joinedCount" END, CASE WHEN link."memberLimit" > 0 THEN link."memberLimit" END))',
      );
      expect(sql).toContain('FROM "TelegramInviteLink" link LEFT JOIN "AdCampaignInviteLinkWindow" w');
      expect(sql).toContain(`campaign."id" ${direction}`);
    },
  );

  it('uses equivalent fallback-date and relation-search predicates for count', () => {
    const where = buildAdCampaignListWhere('workspace-1', {
      search: 'scale',
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
    });

    expect(where.workspaceId).toBe('workspace-1');
    expect(where.telegramChannel).toEqual({ archivedAt: null });
    expect(JSON.stringify(where)).toContain('"placementDate"');
    expect(JSON.stringify(where)).toContain('"hypothesisLinks"');
    expect(where.AND).toHaveLength(2);
  });

  it('filters both the id page and count predicate by a channel scope', () => {
    const filter = { telegramChannelIds: 'channel-1,channel-2' };
    const pageQuery = buildAdCampaignPageIdQuery('workspace-1', filter, 0, 50);
    const where = buildAdCampaignListWhere('workspace-1', filter);

    expect(pageQuery.strings.join('?')).toContain(
      'campaign."telegramChannelId" IN',
    );
    expect(pageQuery.strings.join('?')).toContain(
      'active_channel."archivedAt" IS NULL',
    );
    expect(pageQuery.values).toEqual(
      expect.arrayContaining(['channel-1', 'channel-2']),
    );
    expect(where.telegramChannelId).toEqual({
      in: ['channel-1', 'channel-2'],
    });
  });
});
