import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { McpAgentTokenGuard } from './mcp-agent-token.guard';
import { McpReadersService } from './mcp-readers.service';
import { McpReadonlyServer, type JsonRpcRequest } from './mcp-readonly-server';
import { registerMcpReadTools } from './mcp-readonly-tools';

/** Read-only MCP endpoint for development agents: env token, workspace fixed by env. */
@UseGuards(McpAgentTokenGuard)
@Controller('operations/ai/mcp-agent')
export class McpAgentController {
  private readonly server = new McpReadonlyServer();

  constructor(readers: McpReadersService) {
    registerMcpReadTools(this.server, readers);
  }

  @Post() @HttpCode(200) async rpc(
    @Req() req: { mcpAgentWorkspaceId: string },
    @Body() request: JsonRpcRequest,
  ) {
    return (
      (await this.server.handle(request, {
        workspaceId: req.mcpAgentWorkspaceId,
      })) ?? null
    );
  }
}
