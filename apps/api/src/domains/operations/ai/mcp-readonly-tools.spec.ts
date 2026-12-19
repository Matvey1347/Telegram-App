import { McpReadonlyServer } from './mcp-readonly-server';
import { registerMcpReadTools, type McpReaders } from './mcp-readonly-tools';

const readers = (): McpReaders => ({
  listChannels: jest.fn().mockResolvedValue([{ id: 'c1' }]),
  listAdCampaigns: jest.fn().mockResolvedValue([{ id: 'k1' }]),
  listDeals: jest.fn().mockResolvedValue([]),
  listPublications: jest.fn().mockResolvedValue([]),
  listChannelMetrics: jest.fn().mockResolvedValue([]),
});

const call = (server: McpReadonlyServer, name: string, args = {}) =>
  server.handle(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    { workspaceId: 'w1' },
  );

describe('registerMcpReadTools', () => {
  it('registers only read verbs and passes the session workspace', async () => {
    const r = readers();
    const server = new McpReadonlyServer();
    registerMcpReadTools(server, r);
    const list = await server.handle(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { workspaceId: 'w1' },
    );
    const names = (list?.result as { tools: { name: string }[] }).tools.map(
      (t) => t.name,
    );
    expect(names).toEqual([
      'list_channels',
      'list_ad_campaigns',
      'list_deals',
      'list_publications',
      'list_channel_metrics',
    ]);
    await call(server, 'list_channels', { limit: 5 });
    expect(r.listChannels).toHaveBeenCalledWith('w1', { limit: 5 });
    await call(server, 'list_publications');
    expect(r.listPublications).toHaveBeenCalledWith('w1', { limit: 20 });
    await call(server, 'list_channel_metrics', { limit: 9 });
    expect(r.listChannelMetrics).toHaveBeenCalledWith('w1', { limit: 9 });
  });

  it('caps the page size and rejects a workspace argument', async () => {
    const r = readers();
    const server = new McpReadonlyServer();
    registerMcpReadTools(server, r);
    await call(server, 'list_ad_campaigns', { limit: 100000 });
    expect(r.listAdCampaigns).toHaveBeenCalledWith('w1', { limit: 100 });
    const res = await call(server, 'list_deals', { workspaceId: 'w2' });
    expect(res?.error?.code).toBe(-32602);
    expect(r.listDeals).not.toHaveBeenCalled();
  });
});
