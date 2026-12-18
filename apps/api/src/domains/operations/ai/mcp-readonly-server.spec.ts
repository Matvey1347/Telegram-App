import { McpReadonlyServer, type McpReadTool } from './mcp-readonly-server';

const tool = (over: Partial<McpReadTool> = {}): McpReadTool => ({
  name: 'list_channels',
  description: 'Channels of the workspace',
  inputSchema: { type: 'object', properties: {} },
  handler: jest.fn().mockResolvedValue([{ id: 'c1' }]),
  ...over,
});

const call = (
  server: McpReadonlyServer,
  name: string,
  args?: Record<string, unknown>,
) =>
  server.handle(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    { workspaceId: 'w1' },
  );

describe('McpReadonlyServer', () => {
  it('refuses to register a tool whose name is not a read verb', () => {
    const server = new McpReadonlyServer();
    expect(() => server.register(tool({ name: 'delete_channel' }))).toThrow(
      /read-only/,
    );
  });

  it('lists registered tools without handlers', async () => {
    const server = new McpReadonlyServer();
    server.register(tool());
    const res = await server.handle(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { workspaceId: 'w1' },
    );
    expect(res?.result).toEqual({
      tools: [
        {
          name: 'list_channels',
          description: 'Channels of the workspace',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
    });
  });

  it('runs the handler with the workspace from the session context only', async () => {
    const handler = jest.fn().mockResolvedValue([{ id: 'c1' }]);
    const server = new McpReadonlyServer();
    server.register(tool({ handler }));
    const res = await call(server, 'list_channels', { limit: 5 });
    expect(handler).toHaveBeenCalledWith({ limit: 5 }, { workspaceId: 'w1' });
    expect(res?.result).toMatchObject({ isError: false });
  });

  it('rejects arguments that try to choose another workspace', async () => {
    const handler = jest.fn();
    const server = new McpReadonlyServer();
    server.register(tool({ handler }));
    const res = await call(server, 'list_channels', { workspaceId: 'w2' });
    expect(handler).not.toHaveBeenCalled();
    expect(res?.error?.code).toBe(-32602);
  });

  it('returns an unknown tool error and a tool failure as isError result', async () => {
    const server = new McpReadonlyServer();
    server.register(
      tool({
        handler: jest.fn().mockRejectedValue(new Error('db password leak')),
      }),
    );
    expect((await call(server, 'nope'))?.error?.code).toBe(-32602);
    const failed = await call(server, 'list_channels');
    expect(failed?.result).toMatchObject({ isError: true });
    expect(JSON.stringify(failed)).not.toContain('leak');
  });

  it('does not answer notifications', async () => {
    const server = new McpReadonlyServer();
    expect(
      await server.handle(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { workspaceId: 'w1' },
      ),
    ).toBeUndefined();
  });
});
