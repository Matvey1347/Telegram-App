import { McpController } from './mcp.controller';
import type { McpReadersService } from './mcp-readers.service';

describe('McpController', () => {
  const setup = () => {
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'w1' }),
    };
    const readers = {
      listChannels: jest.fn().mockResolvedValue([{ id: 'c1' }]),
      listAdCampaigns: jest.fn(),
      listDeals: jest.fn(),
    };
    const controller = new McpController(
      authorization as never,
      readers as unknown as McpReadersService,
    );
    return { controller, authorization, readers };
  };

  it('takes the workspace from the session and requires the AI permission', async () => {
    const { controller, authorization, readers } = setup();
    const res = await controller.rpc({ sub: 'u1' } as never, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_channels', arguments: { limit: 3 } },
    });
    expect(authorization.require).toHaveBeenCalledWith(
      'u1',
      'operations.manageAi',
    );
    expect(readers.listChannels).toHaveBeenCalledWith('w1', { limit: 3 });
    expect(res?.error).toBeUndefined();
  });

  it('does not reach readers when authorization fails or workspace is passed', async () => {
    const { controller, authorization, readers } = setup();
    const call = (args: Record<string, unknown>) =>
      controller.rpc({ sub: 'u1' } as never, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_channels', arguments: args },
      });
    const res = await call({ workspaceId: 'w2' });
    expect(res?.error?.code).toBe(-32602);
    authorization.require.mockRejectedValue(new Error('forbidden'));
    await expect(call({})).rejects.toThrow('forbidden');
    expect(readers.listChannels).not.toHaveBeenCalled();
  });
});
