import { UnauthorizedException } from '@nestjs/common';
import { McpAgentTokenGuard } from './mcp-agent-token.guard';

describe('McpAgentTokenGuard', () => {
  const ctx = (authorization?: string) => {
    const req: Record<string, unknown> = { headers: { authorization } };
    return {
      req,
      context: { switchToHttp: () => ({ getRequest: () => req }) } as never,
    };
  };
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('is disabled when token or workspace are not configured', () => {
    delete process.env.MCP_AGENT_TOKEN;
    delete process.env.MCP_AGENT_WORKSPACE_ID;
    expect(() =>
      new McpAgentTokenGuard().canActivate(ctx('Bearer x').context),
    ).toThrow(UnauthorizedException);
  });

  it('rejects a wrong or missing token', () => {
    process.env.MCP_AGENT_TOKEN = 'secret-token-0123456789';
    process.env.MCP_AGENT_WORKSPACE_ID = 'w1';
    const guard = new McpAgentTokenGuard();
    expect(() => guard.canActivate(ctx().context)).toThrow(
      UnauthorizedException,
    );
    expect(() => guard.canActivate(ctx('Bearer nope').context)).toThrow(
      UnauthorizedException,
    );
  });

  it('accepts the token and binds the workspace from env, not from the request', () => {
    process.env.MCP_AGENT_TOKEN = 'secret-token-0123456789';
    process.env.MCP_AGENT_WORKSPACE_ID = 'w1';
    const { req, context } = ctx('Bearer secret-token-0123456789');
    expect(new McpAgentTokenGuard().canActivate(context)).toBe(true);
    expect(req.mcpAgentWorkspaceId).toBe('w1');
  });
});
