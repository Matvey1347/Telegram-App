import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramSystemBotConnectionsService } from './telegram-system-bot-connections.service';
import { TelegramSystemBotNotificationConnectionsService } from './telegram-system-bot-notification-connections.service';
import { TelegramSystemBotHandlerService } from './telegram-system-bot-handler.service';
import { TelegramSystemBotRuntimeService } from './telegram-system-bot-runtime.service';
import type { TelegramSystemBotPostPreviewDraft } from './telegram-system-bot-post-flow.types';
import { TelegramSystemBotPostImportService } from './telegram-system-bot-post-import.service';
import type { TelegramSystemBotUpdate } from './telegram-system-bot-handler.service';
import {
  PrepareTelegramSystemBotPostImportDto,
  TelegramSystemBotSubscriptionsQueryDto,
  UpdateTelegramSystemBotGroupSubscriptionsDto,
  UpdateTelegramSystemBotSubscriptionDto,
} from './dto';

@Controller('telegram/system-bot')
export class TelegramSystemBotController {
  constructor(
    private readonly connections: TelegramSystemBotConnectionsService,
    private readonly notificationConnections: TelegramSystemBotNotificationConnectionsService,
    private readonly runtime: TelegramSystemBotRuntimeService,
    private readonly handler: TelegramSystemBotHandlerService,
    private readonly postImports: TelegramSystemBotPostImportService,
    private readonly workspace: WorkspaceService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Post('webhook')
  webhook(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: TelegramSystemBotUpdate,
  ) {
    return this.runtime.handleWebhook(secret, update);
  }

  @UseGuards(JwtAuthGuard)
  @Get('connection')
  connection(@CurrentUser() user: JwtUser) {
    return this.connections.status(user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('connect/preview')
  preview(@CurrentUser() user: JwtUser, @Query('token') token: string) {
    return this.connections.previewLink(user.sub, token);
  }

  @UseGuards(JwtAuthGuard)
  @Post('connect')
  async connect(@CurrentUser() user: JwtUser, @Body('token') token: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    const confirmed = await this.connections.confirmLink(
      user.sub,
      token,
      workspaceId,
    );
    await this.handler.completeConnection({
      chatId: confirmed.telegramChatId,
      messageId: confirmed.telegramMessageId,
      connectionId: confirmed.connectionId,
    });
    return confirmed.status;
  }

  @UseGuards(JwtAuthGuard)
  @Post('connection/workspace')
  async selectCurrentWorkspace(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    await this.connections.switchWorkspaceForUser(user.sub, workspaceId);
    return { success: true };
  }

  @UseGuards(JwtAuthGuard)
  @Post('post-imports')
  async preparePostImport(
    @CurrentUser() user: JwtUser,
    @Body() dto: PrepareTelegramSystemBotPostImportDto,
    @Headers('x-replace-active-import') replaceActiveHeader?: string,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    if (dto.promoBatch)
      await this.authorization.require(user.sub, 'advertising.create');
    // Asking for a post nobody will hear leaves the user waiting for nothing.
    if (!(await this.runtime.receivesUpdates()))
      throw new ConflictException({
        code: TELEGRAM_SYSTEM_BOT_NOT_LISTENING_ERROR_CODE,
        message: 'This server does not receive messages sent to the bot.',
      });
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    await this.connections.switchWorkspaceForUser(user.sub, workspaceId);
    const connection = await this.connections.workflowScopeForUser(
      user.sub,
      workspaceId,
    );
    return this.postImports.prepare(
      { ...connection, timezone: 'UTC' },
      dto.mode,
      {
        context: dto.context,
        promoBatch: dto.promoBatch,
        replaceActive:
          dto.replaceActive || replaceActiveHeader?.toLowerCase() === 'true',
      },
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('post-imports/recover')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  async recoverRecentPostImport(
    @CurrentUser() user: JwtUser,
    @Query('context') context: string,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    const connection = await this.connections.workflowScopeForUser(
      user.sub,
      workspaceId,
    );
    return this.postImports.recoverRecent(
      { ...connection, timezone: 'UTC' },
      context ?? '',
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('post-imports/:workflowId')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate')
  async postImportResult(
    @CurrentUser() user: JwtUser,
    @Param('workflowId') workflowId: string,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    const connection = await this.connections.workflowScopeForUser(
      user.sub,
      workspaceId,
    );
    return this.postImports.result(
      { ...connection, timezone: 'UTC' },
      workflowId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('post-imports/:workflowId')
  async cancelPostImport(
    @CurrentUser() user: JwtUser,
    @Param('workflowId') workflowId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    const connection = await this.connections.workflowScopeForUser(
      user.sub,
      workspaceId,
    );
    return this.postImports.cancel(
      { ...connection, timezone: 'UTC' },
      workflowId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('post-preview')
  async sendPostPreview(
    @CurrentUser() user: JwtUser,
    @Body() draft: TelegramSystemBotPostPreviewDraft,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    const connection = await this.connections.workflowScopeForUser(
      user.sub,
      workspaceId,
    );
    return this.postImports.sendPreview(
      { ...connection, timezone: 'UTC' },
      draft,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('connection')
  disconnect(@CurrentUser() user: JwtUser) {
    return this.connections.disconnect(user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Get('notification-group')
  async notificationGroup(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.notificationGroupStatus(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('notification-group/link')
  async createNotificationGroupLink(@CurrentUser() user: JwtUser) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.createNotificationGroupLink(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('notification-group')
  async disconnectNotificationGroup(@CurrentUser() user: JwtUser) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.disconnectNotificationGroup(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('notification-account')
  async notificationAccount(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.notificationAccountStatus(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('notification-account/link')
  async createNotificationAccountLink(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.createNotificationAccountLink(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('notification-account')
  async disconnectNotificationAccount(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.notificationConnections.disconnectNotificationAccount(
      workspaceId,
      user.sub,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('subscriptions')
  updateSubscription(
    @CurrentUser() user: JwtUser,
    @Body() payload: UpdateTelegramSystemBotSubscriptionDto,
  ) {
    return this.connections.updateSubscription(user.sub, payload);
  }

  @UseGuards(JwtAuthGuard)
  @Post('subscriptions/group')
  updateGroupSubscriptions(
    @CurrentUser() user: JwtUser,
    @Body() payload: UpdateTelegramSystemBotGroupSubscriptionsDto,
  ) {
    return this.connections.updateGroupSubscriptions(user.sub, payload);
  }

  @UseGuards(JwtAuthGuard)
  @Get('subscriptions')
  subscriptions(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramSystemBotSubscriptionsQueryDto,
  ) {
    return this.connections.subscriptions(user.sub, query.workspaceId);
  }
}
