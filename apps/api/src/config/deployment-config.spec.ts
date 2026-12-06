import {
  apiPort,
  adSalesPlacementPriceBatchEnabled,
  adSalesLocalEditReceiptEnabled,
  adSalesPlacementDraftScheduleEnabled,
  crmRuntimeEnabled,
  crmLocalReactionAssetsEnabled,
  crmLocalWorkspaceExportEnabled,
  crmRuntimeProxyOrigin,
  publicApiOrigin,
  publicWebOrigin,
  trustedProxyHops,
} from './deployment-config';

describe('deployment config', () => {
  it('requires separate explicit admission enablement after rolling drain and never starts local snapshot work', () => {
    expect(adSalesPlacementPriceBatchEnabled({})).toBe(false);
    expect(
      adSalesPlacementDraftScheduleEnabled({
        AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED: 'true',
      }),
    ).toBe(false);
    expect(
      adSalesPlacementPriceBatchEnabled({
        AD_SALES_PLACEMENT_DRAFT_SCHEDULE_ENABLED: 'true',
      }),
    ).toBe(false);
    expect(
      adSalesPlacementPriceBatchEnabled({
        AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED: 'true',
      }),
    ).toBe(true);
    expect(
      adSalesPlacementPriceBatchEnabled({
        AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED: 'true',
        TELEGRAM_BOT_RUNTIME_ENVIRONMENT: 'LOCAL',
      }),
    ).toBe(false);
  });
  it('keeps local edit admission explicit, separate and disabled in local runtime', () => {
    expect(adSalesLocalEditReceiptEnabled({})).toBe(false);
    expect(
      adSalesLocalEditReceiptEnabled({
        AD_SALES_PLACEMENT_PRICE_BATCH_ENABLED: 'true',
      }),
    ).toBe(false);
    expect(
      adSalesLocalEditReceiptEnabled({
        AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED: 'true',
      }),
    ).toBe(true);
    expect(
      adSalesLocalEditReceiptEnabled({
        AD_SALES_LOCAL_EDIT_RECEIPT_ENABLED: 'true',
        TELEGRAM_BOT_RUNTIME_ENVIRONMENT: 'LOCAL',
      }),
    ).toBe(false);
  });
  it('routes CRM only to an explicitly trusted origin and disables a relay host runtime', () => {
    const relay = { CRM_RUNTIME_PROXY_URL: 'https://api.example/' };
    expect(crmRuntimeProxyOrigin(relay)).toBe('https://api.example');
    expect(crmRuntimeEnabled(relay)).toBe(false);
    expect(
      crmRuntimeProxyOrigin({ CRM_RUNTIME_PROXY_URL: 'http://127.0.0.1:4100' }),
    ).toBe('http://127.0.0.1:4100');
    for (const value of [
      'javascript:alert(1)',
      'http://api.example',
      'https://secret@api.example',
      'https://api.example/path',
      'https://api.example?token=secret',
    ])
      expect(() =>
        crmRuntimeProxyOrigin({ CRM_RUNTIME_PROXY_URL: value }),
      ).toThrow('trusted HTTP origin');
    expect(() =>
      crmRuntimeProxyOrigin({
        NODE_ENV: 'production',
        CRM_RUNTIME_PROXY_URL: 'http://127.0.0.1:4100',
      }),
    ).toThrow('trusted HTTP origin');
  });
  it('enables the reaction resolver in development with a local bot, with or without a relay', () => {
    const relay = {
      CRM_RUNTIME_PROXY_URL: 'https://api.example',
      TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: 'test',
    };
    expect(crmLocalReactionAssetsEnabled(relay)).toBe(true);
    expect(
      crmLocalReactionAssetsEnabled({ ...relay, NODE_ENV: 'production' }),
    ).toBe(false);
    expect(
      crmLocalReactionAssetsEnabled({
        CRM_RUNTIME_PROXY_URL: relay.CRM_RUNTIME_PROXY_URL,
      }),
    ).toBe(false);
    expect(
      crmLocalReactionAssetsEnabled({
        TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: 'test',
      }),
    ).toBe(true);
  });
  it('designates only one local API port for the shared CRM runtime', () => {
    const local = { CRM_RUNTIME_OWNER_API_PORT: '4000' };
    expect(crmRuntimeEnabled({ ...local, API_PORT: '4000' })).toBe(true);
    expect(crmRuntimeEnabled({ ...local, API_PORT: '4001' })).toBe(false);
    expect(
      crmRuntimeEnabled({
        ...local,
        API_PORT: '4000',
        CRM_RUNTIME_ENABLED: 'false',
      }),
    ).toBe(false);
    expect(crmRuntimeEnabled({})).toBe(true);
    expect(() =>
      crmRuntimeEnabled({ CRM_RUNTIME_OWNER_API_PORT: 'invalid' }),
    ).toThrow('valid TCP port');
  });
  it('serves CRM export from a loopback development database only', () => {
    const local = { DATABASE_URL: 'postgresql://127.0.0.1:5432/app' };
    expect(crmLocalWorkspaceExportEnabled(local)).toBe(true);
    expect(
      crmLocalWorkspaceExportEnabled({ ...local, NODE_ENV: 'production' }),
    ).toBe(false);
    expect(
      crmLocalWorkspaceExportEnabled({
        DATABASE_URL: 'postgresql://db.example/app',
      }),
    ).toBe(false);
    expect(crmLocalWorkspaceExportEnabled({ DATABASE_URL: 'invalid' })).toBe(
      false,
    );
  });
  it('uses FRONTEND_URL as the single public web origin', () => {
    expect(publicWebOrigin({ FRONTEND_URL: ' https://web.example/ ' })).toBe(
      'https://web.example',
    );
  });

  it('normalizes configured URLs to HTTP origins and rejects invalid protocols', () => {
    expect(
      publicWebOrigin({ FRONTEND_URL: 'https://web.example/product/path' }),
    ).toBe('https://web.example');
    expect(publicWebOrigin({ FRONTEND_URL: 'javascript:alert(1)' })).toBe(
      undefined,
    );
    expect(publicWebOrigin({ FRONTEND_URL: 'not-a-url' })).toBe(undefined);
  });

  it('never exposes a development tunnel as the production web origin', () => {
    expect(
      publicWebOrigin({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://stale.ngrok-free.app/finance/old',
      }),
    ).toBe(undefined);
    expect(
      publicWebOrigin({
        NODE_ENV: 'development',
        FRONTEND_URL: 'https://active.trycloudflare.com',
      }),
    ).toBe('https://active.trycloudflare.com');
    expect(
      publicWebOrigin({
        TELEGRAM_BOT_RUNTIME_ENVIRONMENT: 'PRODUCTION',
        FRONTEND_URL: 'https://stale.ngrok-free.app',
      }),
    ).toBe(undefined);
  });

  it('uses canonical API_PUBLIC_URL for public API callbacks', () => {
    expect(publicApiOrigin({ API_PUBLIC_URL: 'https://api.example/' })).toBe(
      'https://api.example',
    );
  });

  it('resolves the deployment port without a product-specific setting', () => {
    expect(apiPort({ PORT: '8080', API_PORT: '4000' })).toBe(8080);
    expect(apiPort({ API_PORT: '4100' })).toBe(4100);
    expect(apiPort({})).toBe(4000);
  });

  it('trusts one ingress hop in production and no proxy in local development', () => {
    expect(trustedProxyHops({ NODE_ENV: 'production' })).toBe(1);
    expect(trustedProxyHops({ NODE_ENV: 'development' })).toBe(0);
    expect(
      trustedProxyHops({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '2' }),
    ).toBe(2);
    expect(
      trustedProxyHops({ NODE_ENV: 'production', TRUST_PROXY_HOPS: '99' }),
    ).toBe(1);
  });
});
