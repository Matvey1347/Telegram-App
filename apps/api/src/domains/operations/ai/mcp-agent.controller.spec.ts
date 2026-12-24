import { McpAgentController } from './mcp-agent.controller';
import type { McpReadersService } from './mcp-readers.service';

describe('McpAgentController', () => {
  it('uses the env-bound workspace and ignores a workspace in arguments', async () => {
    const readers = { listChannels: jest.fn().mockResolvedValue([]) };
    const controller = new McpAgentController(
      readers as unknown as McpReadersService,
    );
    const call = (args: Record<string, unknown>) =>
      controller.rpc(
        { mcpAgentWorkspaceId: 'wEnv' },
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_channels', arguments: args },
        },
      );
    await call({ limit: 5 });
    expect(readers.listChannels).toHaveBeenCalledWith('wEnv', { limit: 5 });
    const res = await call({ workspaceId: 'other' });
    expect(res?.error?.code).toBe(-32602);
    expect(readers.listChannels).toHaveBeenCalledTimes(1);
  });
});
