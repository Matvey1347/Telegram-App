import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Static bearer token for development agents (not a user JWT). The token and the
 * single workspace it may read come only from env; disabled when either is unset.
 */
@Injectable()
export class McpAgentTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const token = process.env.MCP_AGENT_TOKEN;
    const workspaceId = process.env.MCP_AGENT_WORKSPACE_ID;
    if (!token || token.length < 16 || !workspaceId) {
      throw new UnauthorizedException();
    }
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      mcpAgentWorkspaceId?: string;
    }>();
    const match = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!match || !timingSafeEqual(digest(match[1]), digest(token))) {
      throw new UnauthorizedException();
    }
    req.mcpAgentWorkspaceId = workspaceId;
    return true;
  }
}
