import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { McpAgentTokenGuard } from './mcp-agent-token.guard';

describe('McpAgentTokenGuard', () => {
  const ctx = (authorization?: string) => {
    const req: Record<string, unknown> = { headers: { authorization } };
    return {
      req,
      context: { switchToHttp: () => ({ getRequest: () => req }) } as never,
    };
  };
  const guardWith = (values: Record<string, string>) =>
    new McpAgentTokenGuard({
      get: (key: string) => values[key],
    } as unknown as ConfigService);
  const configured = {
    MCP_AGENT_TOKEN: 'secret-token-0123456789',
    MCP_AGENT_WORKSPACE_ID: 'w1',
  };

  it('is disabled when token or workspace are not configured', () => {
    expect(() => guardWith({}).canActivate(ctx('Bearer x').context)).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a wrong or missing token', () => {
    const guard = guardWith(configured);
    expect(() => guard.canActivate(ctx().context)).toThrow(
      UnauthorizedException,
    );
    expect(() => guard.canActivate(ctx('Bearer nope').context)).toThrow(
      UnauthorizedException,
    );
  });

  it('accepts the token and binds the workspace from env, not from the request', () => {
    const { req, context } = ctx('Bearer secret-token-0123456789');
    expect(guardWith(configured).canActivate(context)).toBe(true);
    expect(req.mcpAgentWorkspaceId).toBe('w1');
  });
});
