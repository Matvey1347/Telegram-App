import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';

describe('resolveAdSalesTestDatabaseUrl', () => {
  const url = 'postgresql://postgres:postgres@127.0.0.1:5432/ad_sales_qa_ci?schema=public';

  it('returns the configured scratch database URL', () => {
    expect(resolveAdSalesTestDatabaseUrl({ AD_SALES_TEST_DATABASE_URL: url })).toBe(url);
  });

  it('returns undefined locally so the race suites skip without a database', () => {
    expect(resolveAdSalesTestDatabaseUrl({})).toBeUndefined();
  });

  it('fails loudly in CI when the variable is missing instead of skipping silently', () => {
    expect(() => resolveAdSalesTestDatabaseUrl({ CI: 'true' })).toThrow(
      /AD_SALES_TEST_DATABASE_URL is not set in CI.*ad_sales_qa_/,
    );
  });
});
