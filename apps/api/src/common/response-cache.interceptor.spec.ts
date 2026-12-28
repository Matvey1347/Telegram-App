import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { of, lastValueFrom } from 'rxjs';
import { ResponseCacheInterceptor } from './response-cache.interceptor';
import { ResponseCacheService } from './response-cache.service';

describe('ResponseCacheInterceptor', () => {
  const httpContext = (request: {
    method: string;
    originalUrl: string;
    headers: Record<string, string | undefined>;
    user?: { sub?: string };
  }): ExecutionContext =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    }) as ExecutionContext;

  it('caches GET telegram channel responses', async () => {
    const getOrSet = jest.fn(
      (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
    );
    const cache = {
      getOrSet,
      clearByPrefix: jest.fn(),
    } as unknown as ResponseCacheService;
    const interceptor = new ResponseCacheInterceptor(cache);

    const result = await lastValueFrom(
      interceptor.intercept(
        httpContext({
          method: 'GET',
          originalUrl: '/telegram-channels/cm123',
          headers: { 'x-workspace-id': 'ws-1' },
          user: { sub: 'user-1' },
        }),
        { handle: () => of({ ok: true }) } as CallHandler,
      ),
    );

    expect(result).toEqual({ ok: true });
    expect(getOrSet).toHaveBeenCalledTimes(1);
    expect(getOrSet.mock.calls[0][0]).toBe(
      'api:user-1:ws-1:GET:/telegram-channels/cm123',
    );
  });

  it('keeps permission-sensitive CRM contact lists out of the server cache', async () => {
    const getOrSet = jest.fn(
      (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
    );
    const cache = {
      getOrSet,
      clearByPrefix: jest.fn(),
    } as unknown as ResponseCacheService;
    const interceptor = new ResponseCacheInterceptor(cache);

    await lastValueFrom(
      interceptor.intercept(
        httpContext({
          method: 'GET',
          originalUrl:
            '/telegram-crm/contacts?page=1&pageSize=12&stage=CUSTOMER',
          headers: { 'x-workspace-id': 'ws-1' },
          user: { sub: 'user-1' },
        }),
        { handle: () => of({ items: [] }) } as CallHandler,
      ),
    );

    expect(getOrSet).not.toHaveBeenCalled();
  });

  it.each([
    '/publication-summary',
    '/api/publication-summary?fresh=1',
    '/telegram-channels/channel-1/analytics-sources',
    '/api/telegram-channels/channel-1/analytics-sources?view=all',
    '/telegram-channels/channel-1/ai-posting/test-runs',
    '/telegram-channels/channel-1/managed-posts?autopilotRunId=run-1&all=true',
    '/api/telegram-channels/channel-1/managed-posts?all=true&autopilotRunId=run-1',
    '/workspace-jobs?scope=active',
    '/api/workspace-jobs/job-1',
    '/api/telegram-channels/channel-1/ai-posting/test-runs/run-1/progress',
    '/telegram-crm/conversations/conversation-1/messages?pageSize=50',
    '/api/telegram-crm/conversations/conversation-1/messages?pageSize=50',
    '/telegram-crm/conversations?contactId=contact-1',
    '/telegram-crm/unread',
    '/telegram-ad-sales/advertisers/client/activities',
    '/api/telegram-ad-sales/advertisers/client',
    '/telegram-ad-sales?page=1',
    '/telegram-crm/manual-contacts',
    '/api/telegram-crm/manual-contacts/client/workflow',
    '/telegram-crm/contacts/client/chat-context',
    '/telegram-crm/contacts',
    '/telegram-crm/inbox',
    '/telegram-crm/conversations/conversation-1/sales-workflow',
    '/telegram-crm/contacts/contact-1/purchases?limit=20',
    '/api/telegram-crm/package-sales-context?limit=20',
    '/telegram-crm/inbox/conversations?filter=ALL&limit=50',
    '/api/telegram-crm/inbox/conversations?filter=UNREAD',
    '/telegram-crm/conversations/conversation-1/copilot',
    '/api/telegram-crm/conversations/conversation-1/copilot/context?productIds=product-1',
    '/telegram-crm/lead-discovery/sources',
    '/api/telegram-crm/lead-discovery/candidates?reviewStatus=PENDING',
    '/telegram-crm/lead-discovery/config',
    '/api/telegram-channel-message-templates/template-1',
    '/operations/ai/config',
    '/api/operations/ai/usage?scope=SALES',
    '/operations/ai/operations?limit=25',
    '/operations/notifications?limit=20',
    '/operations/notifications/unread-count',
    '/api/operations/notifications/unread-count',
  ])('never caches realtime data at %s', async (originalUrl) => {
    const getOrSet = jest.fn();
    const interceptor = new ResponseCacheInterceptor({
      getOrSet,
      clearByPrefix: jest.fn(),
    } as unknown as ResponseCacheService);

    await expect(
      lastValueFrom(
        interceptor.intercept(
          httpContext({
            method: 'GET',
            originalUrl,
            headers: { 'x-workspace-id': 'ws-1' },
            user: { sub: 'user-1' },
          }),
          { handle: () => of({ ok: true }) } as CallHandler,
        ),
      ),
    ).resolves.toEqual({ ok: true });
    expect(getOrSet).not.toHaveBeenCalled();
  });

  it('invalidates cache only after a successful mutation response', async () => {
    const clearByPrefix = jest.fn();
    const cache = {
      getOrSet: jest.fn(),
      clearByPrefix,
    } as unknown as ResponseCacheService;
    const interceptor = new ResponseCacheInterceptor(cache);

    const response$ = interceptor.intercept(
      httpContext({
        method: 'POST',
        originalUrl: '/telegram-channels/cm123/sync-now',
        headers: { 'x-workspace-id': 'ws-1' },
        user: { sub: 'user-1' },
      }),
      { handle: () => of({ status: 'success' }) } as CallHandler,
    );

    expect(clearByPrefix).not.toHaveBeenCalled();

    const result = await lastValueFrom(response$);

    expect(result).toEqual({ status: 'success' });
    expect(clearByPrefix).toHaveBeenNthCalledWith(1, 'api:user-1:ws-1');
    expect(clearByPrefix).toHaveBeenNthCalledWith(2, 'api:user-1:no-workspace');
  });

  describe('message templates', () => {
    const run = async (method: string, originalUrl: string) => {
      const getOrSet = jest.fn(
        (_k: string, _t: number, load: () => Promise<unknown>) => load(),
      );
      const clearByPrefix = jest.fn();
      const interceptor = new ResponseCacheInterceptor({
        getOrSet,
        clearByPrefix,
      } as unknown as ResponseCacheService);
      await lastValueFrom(
        interceptor.intercept(
          httpContext({
            method,
            originalUrl,
            headers: { 'x-workspace-id': 'ws-1' },
            user: { sub: 'user-1' },
          }),
          { handle: () => of({ ok: true }) } as CallHandler,
        ),
      );
      return { getOrSet, clearByPrefix };
    };

    it('keeps the template list cacheable', async () => {
      const { getOrSet } = await run(
        'GET',
        '/telegram-channel-message-templates',
      );
      expect(getOrSet).toHaveBeenCalledTimes(1);
    });

    it('does not drop cached reads on the read-only source POST', async () => {
      for (const url of [
        '/telegram-channel-message-templates/source',
        '/api/telegram-channel-message-templates/source',
      ]) {
        const { clearByPrefix } = await run('POST', url);
        expect(clearByPrefix).not.toHaveBeenCalled();
      }
    });

    it('still invalidates on real template writes', async () => {
      for (const [method, url] of [
        ['POST', '/telegram-channel-message-templates'],
        ['PATCH', '/telegram-channel-message-templates/template-1'],
        ['DELETE', '/telegram-channel-message-templates/template-1'],
      ]) {
        const { clearByPrefix } = await run(method, url);
        expect(clearByPrefix).toHaveBeenCalled();
      }
    });
  });
});
