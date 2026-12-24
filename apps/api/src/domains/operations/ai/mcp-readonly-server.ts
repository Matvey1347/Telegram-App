import { HttpException } from '@nestjs/common';

/**
 * Read-only MCP (JSON-RPC 2.0) core for agents. Tools are thin handlers over
 * normal domain services; the workspace comes only from the authenticated
 * session context, never from tool arguments. Writes are not representable.
 */
export type McpContext = { workspaceId: string };

export type McpReadTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>, ctx: McpContext) => Promise<unknown>;
};

export type JsonRpcRequest = {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
};

export type JsonRpcResponse = {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
};

const READ_NAME = /^(list|get|search|count)_[a-z0-9_]+$/;
const FORBIDDEN_ARGS = ['workspaceId', 'workspace_id'];

export class McpReadonlyServer {
  private readonly tools = new Map<string, McpReadTool>();

  register(tool: McpReadTool) {
    if (!READ_NAME.test(tool.name))
      throw new Error(`MCP server is read-only: bad tool name ${tool.name}`);
    this.tools.set(tool.name, tool);
  }

  async handle(
    req: JsonRpcRequest,
    ctx: McpContext,
  ): Promise<JsonRpcResponse | undefined> {
    if (req.id === undefined) return undefined;
    const ok = (result: unknown): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id: req.id ?? null,
      result,
    });
    const fail = (code: number, message: string): JsonRpcResponse => ({
      jsonrpc: '2.0',
      id: req.id ?? null,
      error: { code, message },
    });
    switch (req.method) {
      case 'initialize':
        return ok({
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'nexeloq-readonly', version: '1' },
        });
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({
          tools: [...this.tools.values()].map(
            ({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema,
            }),
          ),
        });
      case 'tools/call':
        return this.call(req, ctx, ok, fail);
      default:
        return fail(-32601, 'Method not found');
    }
  }

  private async call(
    req: JsonRpcRequest,
    ctx: McpContext,
    ok: (r: unknown) => JsonRpcResponse,
    fail: (c: number, m: string) => JsonRpcResponse,
  ) {
    const tool = this.tools.get(req.params?.name ?? '');
    if (!tool) return fail(-32602, 'Unknown tool');
    const args = req.params?.arguments ?? {};
    if (FORBIDDEN_ARGS.some((key) => key in args))
      return fail(-32602, 'Workspace is fixed by the session');
    try {
      const data = await tool.handler(args, { workspaceId: ctx.workspaceId });
      return ok({
        isError: false,
        content: [{ type: 'text', text: JSON.stringify(data) }],
      });
    } catch (error) {
      return ok({
        isError: true,
        content: [
          {
            type: 'text',
            text:
              error instanceof HttpException ? error.message : 'Tool failed',
          },
        ],
      });
    }
  }
}
