import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramPostBatchCommandService } from './telegram-post-batch-command.service';
import {
  ImportTelegramPostBatchDto,
  ImportTelegramPostBatchPostDto,
  CreateAndDispatchTelegramPostBatchDto,
  CreateTelegramPostBatchDto,
  DispatchTelegramPostBatchDto,
  TelegramPostBatchDeliveriesQueryDto,
  TelegramPostBatchListQueryDto,
  UpdateTelegramPostBatchDto,
} from './telegram-post-batch.dto';
import { TelegramPostBatchReadService } from './telegram-post-batch-read.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-post-batches')
export class TelegramPostBatchesController {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly read: TelegramPostBatchReadService,
    private readonly command: TelegramPostBatchCommandService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Post()
  async createDraft(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramPostBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.command.createDraft(user.sub, dto);
  }

  @Post('import')
  async importWorkflow(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportTelegramPostBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.command.importWorkflow(user.sub, dto.workflowId);
  }

  @Post('dispatch')
  async createAndDispatch(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateAndDispatchTelegramPostBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.command.createAndDispatch(user.sub, dto);
  }

  @Get()
  async list(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramPostBatchListQueryDto,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.read.list(workspaceId, query.page, query.pageSize);
  }

  @Get(':id')
  async get(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.read.get(workspaceId, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramPostBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.command.update(user.sub, id, dto);
  }

  @Delete(':id')
  async removeDraft(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.command.removeDraft(user.sub, id);
  }

  @Post(':id/posts')
  async addPost(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.command.addPost(user.sub, id);
  }

  @Post(':id/posts/:postId/import')
  async importPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: ImportTelegramPostBatchPostDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.command.importPost(user.sub, id, postId, dto);
  }

  @Post(':id/dispatch')
  async dispatch(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: DispatchTelegramPostBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.command.dispatch(user.sub, id, dto.expectedVersion);
  }

  @Get(':id/deliveries')
  async deliveries(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramPostBatchDeliveriesQueryDto,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.read.deliveries(workspaceId, id, query.page, query.pageSize);
  }
}
