import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { McpReadersService } from './mcp-readers.service';
import { McpReadonlyServer, type JsonRpcRequest } from './mcp-readonly-server';
import { registerMcpReadTools } from './mcp-readonly-tools';

/** Read-only MCP endpoint (JSON-RPC over HTTP). Workspace comes from the session, never the body. */
@UseGuards(JwtAuthGuard)
@Controller('operations/ai/mcp')
export class McpController {
  private readonly server = new McpReadonlyServer();

  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    readers: McpReadersService,
  ) {
    registerMcpReadTools(this.server, readers);
  }

  @Post() @HttpCode(200) async rpc(
    @CurrentUser() user: JwtUser,
    @Body() request: JsonRpcRequest,
  ) {
    const access = await this.authorization.require(
      user.sub,
      'operations.manageAi',
    );
    return (
      (await this.server.handle(request, {
        workspaceId: access.workspaceId,
      })) ?? null
    );
  }
}
