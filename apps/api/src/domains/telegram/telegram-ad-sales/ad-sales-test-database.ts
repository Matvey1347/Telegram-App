/**
 * Scratch PostgreSQL for the ad-sales money and race suites (*.postgres.integration.spec.ts).
 * Locally the suites skip without the variable. In CI (`CI=true`) a missing variable is a
 * configuration error: throwing here fails the job instead of skipping the race tests silently.
 */
export const AD_SALES_TEST_DATABASE_ENV = 'AD_SALES_TEST_DATABASE_URL';

// The caller passes its environment object in. Reading the global environment
// here would break the architecture boundary (config modules and specs only).
export function resolveAdSalesTestDatabaseUrl(
  env: NodeJS.ProcessEnv,
): string | undefined {
  const url = env[AD_SALES_TEST_DATABASE_ENV];
  if (url) return url;
  if (env.CI === 'true') {
    throw new Error(
      `${AD_SALES_TEST_DATABASE_ENV} is not set in CI: ad-sales race tests would be skipped. ` +
        'Set it in .github/workflows/ci.yml (api-checks) to a one-off database named ad_sales_qa_*.',
    );
  }
  return undefined;
}
