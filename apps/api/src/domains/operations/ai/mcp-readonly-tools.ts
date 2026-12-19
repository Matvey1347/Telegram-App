import type { McpReadonlyServer } from './mcp-readonly-server';

/**
 * Read ports for the MCP tools. Implementations are thin adapters over the
 * normal domain services (no direct SQL); the workspace id always comes from
 * the authenticated session context.
 */
export type McpListArgs = { limit: number };
export type McpReaders = {
  listChannels: (workspaceId: string, args: McpListArgs) => Promise<unknown>;
  listAdCampaigns: (workspaceId: string, args: McpListArgs) => Promise<unknown>;
  listDeals: (workspaceId: string, args: McpListArgs) => Promise<unknown>;
  listPublications: (
    workspaceId: string,
    args: McpListArgs,
  ) => Promise<unknown>;
  listChannelMetrics: (
    workspaceId: string,
    args: McpListArgs,
  ) => Promise<unknown>;
};

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

const listSchema = {
  type: 'object',
  properties: { limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT } },
  additionalProperties: false,
};

function pageLimit(args: Record<string, unknown>): number {
  const raw = Number(args.limit);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(raw), MAX_LIMIT);
}

export function registerMcpReadTools(
  server: McpReadonlyServer,
  readers: McpReaders,
) {
  const defs: [string, string, keyof McpReaders][] = [
    ['list_channels', 'Telegram channels of the workspace', 'listChannels'],
    [
      'list_ad_campaigns',
      'Advertising campaigns of the workspace',
      'listAdCampaigns',
    ],
    ['list_deals', 'Ad sale deals of the workspace', 'listDeals'],
    [
      'list_publications',
      'Managed channel publications (status and times, no title or text)',
      'listPublications',
    ],
    [
      'list_channel_metrics',
      'Daily channel metrics (subscribers, views, growth)',
      'listChannelMetrics',
    ],
  ];
  for (const [name, description, reader] of defs) {
    server.register({
      name,
      description,
      inputSchema: listSchema,
      handler: (args, ctx) =>
        readers[reader](ctx.workspaceId, { limit: pageLimit(args) }),
    });
  }
}
