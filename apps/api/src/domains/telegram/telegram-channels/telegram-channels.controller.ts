import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  DeepSyncDto,
  CreateTelegramChannelAdAnalysisDto,
  CreateTelegramManagedPostDto,
  CreateTelegramChannelDto,
  HistoricalSyncDto,
  ImportTelegramManagedPostsDto,
  ManagedPostLinkTargetsQueryDto,
  ManagedPostsCalendarQueryDto,
  TelegramChannelSelectQueryDto,
  TelegramChannelDisplayQueryDto,
  TelegramChannelInviteLinksQueryDto,
  TelegramChannelListQueryDto,
  TelegramChannelPostsQueryDto,
  TelegramManagedPostsQueryDto,
  MovePostChannelDto,
  PostIdsDto,
  ReorderManagedPostSidebarDto,
  ReturnTelegramManagedPostToDraftDto,
  SyncChannelStatsDto,
  SyncPostsMetricsDto,
  ScheduleTelegramManagedPostDto,
  SetManagedPostTelegramUrlDto,
  PublishTelegramManagedPostDto,
  ReplaceTelegramManagedPostDto,
  ScheduleManagedPostsBatchDto,
  SlotDraftsQueryDto,
  SyncNowDto,
  UpdateTelegramChannelDto,
  UpdateTelegramChannelAdAnalysisDto,
  UpdateTelegramPostManualMetricsDto,
  UpdateTelegramManagedPostDto,
} from './dto';
import { TelegramChannelsService } from './telegram-channels.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { TelegramChannelGptContextExporter } from './telegram-channel-gpt-context-exporter.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelsController {
  constructor(
    private service: TelegramChannelsService,
    private readonly streamResponse: StreamResponseService,
    private readonly gptContextExporter: TelegramChannelGptContextExporter,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  private async streamBulkAction(
    res: Response,
    action: (
      onProgress: (item: unknown, current: number, total: number) => void,
      signal: AbortSignal,
    ) => Promise<unknown>,
    eventPrefix: string,
  ) {
    return this.streamResponse.stream(res, { eventPrefix, action });
  }

  @Get() findAll(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramChannelListQueryDto,
  ) {
    return this.service.findAll(user.sub, query);
  }

  @Get('select')
  select(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramChannelSelectQueryDto,
  ) {
    return this.service.selectOptions(user.sub, query);
  }

  @Post(':id/inline-buttons-access/check')
  checkInlineButtonPublishingAccess(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.checkInlineButtonPublishingAccess(user.sub, id);
  }

  @Post(':id/system-bot-access/check')
  checkProductionSystemBotPublishingAccess(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.checkProductionSystemBotPublishingAccess(user.sub, id);
  }

  @Post() async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramChannelDto,
  ) {
    await this.authorization.require(user.sub, 'channels.create');
    return this.service.create(user.sub, dto);
  }

  @Get(':id/managed-posts/slot-drafts')
  slotDrafts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: SlotDraftsQueryDto,
  ) {
    return this.service.slotDrafts(user.sub, id, query.at, query.replacing);
  }

  @Get(':id/managed-posts/link-targets')
  managedPostLinkTargets(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: ManagedPostLinkTargetsQueryDto,
  ) {
    return this.service.managedPostLinkTargets(user.sub, id, query);
  }

  @Get(':id/managed-posts')
  managedPosts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramManagedPostsQueryDto,
  ) {
    return this.service.managedPosts(user.sub, id, query);
  }

  @Get(':id/managed-posts/calendar')
  managedPostsCalendar(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: ManagedPostsCalendarQueryDto,
  ) {
    return this.service.managedPostsCalendar(user.sub, id, query);
  }

  @Get(':id/managed-posts/:postId')
  managedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    return this.service.managedPost(user.sub, id, postId);
  }

  @Post(':id/managed-posts/sync')
  async syncManagedPosts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.syncManagedPosts(user.sub, id);
  }

  @Post(':id/managed-posts/verify-telegram-ids')
  async verifyManagedPostTelegramIds(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.verifyManagedPostTelegramIds(user.sub, id);
  }

  @Post(':id/managed-posts/:postId/verify-telegram-id')
  async verifyManagedPostTelegramId(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.verifyManagedPostTelegramId(user.sub, id, postId);
  }

  @Post(':id/managed-posts/sync-stream')
  async syncManagedPostsStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.streamBulkAction(
      res,
      (onProgress) => this.service.syncManagedPosts(user.sub, id, onProgress),
      'telegram_channel.managed_posts_sync_stream',
    );
  }

  @Patch(':id/managed-posts/:postId/telegram-url')
  async setManagedPostTelegramUrl(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: SetManagedPostTelegramUrlDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.setManagedPostTelegramUrl(
      user.sub,
      id,
      postId,
      dto.telegramUrl,
    );
  }

  @Get(':id/managed-posts/:postId/history')
  managedPostHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    return this.service.managedPostHistory(user.sub, id, postId);
  }

  @Post(':id/managed-posts/:postId/history/:revisionId/restore')
  async restoreManagedPostHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Param('revisionId') revisionId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.restoreManagedPostRevision(
      user.sub,
      id,
      postId,
      revisionId,
    );
  }

  @Post(':id/managed-posts/reorder-sidebar')
  async reorderManagedPostSidebar(
    @CurrentUser() user: JwtUser,
    @Param('id') channelId: string,
    @Body() dto: ReorderManagedPostSidebarDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.reorderManagedPostSidebar(user.sub, channelId, dto);
  }

  @Post(':id/managed-posts')
  async createManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramManagedPostDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.service.createManagedPost(user.sub, id, dto);
  }

  @Post(':id/managed-posts/import')
  async importManagedPosts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportTelegramManagedPostsDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.service.importManagedPosts(user.sub, id, dto);
  }

  @Post(':id/managed-posts/import-stream')
  async importManagedPostsStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportTelegramManagedPostsDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.streamBulkAction(
      res,
      (onProgress, signal) =>
        this.service.importManagedPosts(user.sub, id, dto, onProgress, signal),
      'telegram_channel.managed_posts_import_stream',
    );
  }

  @Patch(':id/managed-posts/:postId')
  async updateManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: UpdateTelegramManagedPostDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.updateManagedPost(user.sub, id, postId, dto);
  }

  @Post(':id/managed-posts/:postId/move-channel')
  async moveManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: MovePostChannelDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.moveManagedPost(user.sub, id, postId, dto);
  }

  @Post(':id/managed-posts/:postId/publish')
  async publishManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: PublishTelegramManagedPostDto,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.service.publishManagedPostNow(user.sub, id, postId, dto);
  }

  @Post(':id/managed-posts/:postId/publish-stream')
  async publishManagedPostStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: PublishTelegramManagedPostDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.streamResponse.stream(res, {
      eventPrefix: 'telegram_channel.managed_post_publish_stream',
      heartbeatIntervalMs: 10_000,
      action: (onProgress) =>
        this.service.publishManagedPostNow(
          user.sub,
          id,
          postId,
          dto,
          onProgress,
        ),
    });
  }

  @Post(':id/managed-posts/:postId/schedule')
  async scheduleManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: ScheduleTelegramManagedPostDto,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.service.scheduleManagedPostForUser(user.sub, id, postId, dto);
  }

  @Post(':id/managed-posts/:postId/schedule-stream')
  async scheduleManagedPostStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: ScheduleTelegramManagedPostDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.streamResponse.stream(res, {
      eventPrefix: 'telegram_channel.managed_post_schedule_stream',
      heartbeatIntervalMs: 10_000,
      action: (onProgress) =>
        this.service.scheduleManagedPostForUser(user.sub, id, postId, dto, onProgress),
    });
  }

  @Post(':id/managed-posts/:postId/replace-stream')
  async replaceScheduledPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: ReplaceTelegramManagedPostDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.streamResponse.stream(res, {
      eventPrefix: 'telegram_channel.managed_post_replace_stream',
      heartbeatIntervalMs: 10_000,
      action: () => this.service.replaceScheduledPost(user.sub, id, postId, dto),
    });
  }

  @Post(':id/managed-posts/:postId/return-to-draft')
  async returnManagedPostToDraft(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto?: ReturnTelegramManagedPostToDraftDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.returnManagedPostToDraftForUser(
      user.sub,
      id,
      postId,
      dto?.onlyIfMissing,
    );
  }

  @Post(':id/managed-posts/schedule-batch')
  async scheduleManagedPostsBatch(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ScheduleManagedPostsBatchDto,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.service.scheduleManagedPostsBatch(user.sub, id, dto);
  }

  @Post(':id/managed-posts/schedule-batch-stream')
  async scheduleManagedPostsBatchStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ScheduleManagedPostsBatchDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.scheduleManagedPostsBatch(user.sub, id, dto, onProgress),
      'telegram_channel.managed_posts_schedule_batch_stream',
    );
  }

  @Post(':id/managed-posts/delete-batch')
  async deleteManagedPostsBatch(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: PostIdsDto,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.service.deleteManagedPostsBatch(user.sub, id, dto);
  }

  @Post(':id/managed-posts/delete-batch-stream')
  async deleteManagedPostsBatchStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: PostIdsDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.deleteManagedPostsBatch(user.sub, id, dto, onProgress),
      'telegram_channel.managed_posts_delete_batch_stream',
    );
  }

  @Delete(':id/managed-posts/:postId')
  async deleteManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.service.deleteManagedPostForUser(user.sub, id, postId);
  }

  /**
   * Refuses a post that went out while the caller still showed it as planned.
   * Its own address, not an option of the route above: an API that does not
   * know it answers 404 and deletes nothing.
   */
  @Delete(':id/managed-posts/:postId/unpublished')
  async deleteUnpublishedManagedPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.service.deleteManagedPostForUser(user.sub, id, postId, {
      onlyUnpublished: true,
    });
  }

  @Get(':id/ad-analyses')
  adAnalyses(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.adAnalyses(user.sub, id);
  }

  @Post(':id/ad-analyses')
  async createAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramChannelAdAnalysisDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    return this.service.createAdAnalysis(user.sub, id, dto);
  }

  @Patch(':id/ad-analyses/:analysisId')
  // Own-or-any is checked in the service, which loads the record.
  updateAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('analysisId') analysisId: string,
    @Body() dto: UpdateTelegramChannelAdAnalysisDto,
  ) {
    return this.service.updateAdAnalysis(user.sub, id, analysisId, dto);
  }

  @Delete(':id/ad-analyses/:analysisId')
  // Own-or-any is checked in the service, which loads the record.
  deleteAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('analysisId') analysisId: string,
  ) {
    return this.service.deleteAdAnalysis(user.sub, id, analysisId);
  }

  @Get(':id') findOne(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }

  @Patch(':id') async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramChannelDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.update(user.sub, id, dto);
  }

  @Post(':id/archive') async archive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.archive(user.sub, id);
  }

  @Post(':id/restore') async restore(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.restore(user.sub, id);
  }

  @Get(':id/audience') audience(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.audience(user.sub, id);
  }

  @Post(':id/audience-snapshot') async createAudienceSnapshot(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.createAudienceSnapshot(user.sub, id, 'manual');
  }

  @Get(':id/audience-snapshots') audienceSnapshots(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.audienceSnapshots(user.sub, id, Number(limit || 50));
  }

  @Get(':id/financial-summary') financialSummary(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramChannelDisplayQueryDto,
  ) {
    return this.service.financialSummary(user.sub, id, query.displayCurrency);
  }

  @Get(':id/traffic-attribution') trafficAttribution(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.trafficAttribution(user.sub, id);
  }

  @Get(':id/export') async exportChannel(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('sections') sections: string | undefined,
    @Query('displayCurrency') displayCurrency: string | undefined,
    @Res() response: Response,
  ) {
    const { buffer, filename } = await this.service.exportChannelWorkbook(
      user.sub,
      id,
      sections?.split(',').filter(Boolean),
      displayCurrency,
    );
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    response.send(buffer);
  }

  @Get(':id/gpt-context') async gptContext(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('purpose') purpose: string | undefined,
    @Res() response: Response,
  ) {
    const { buffer, filename } =
      purpose === 'calendar-plan'
        ? await this.gptContextExporter.exportCalendarPlanInstruction(
            user.sub,
            id,
          )
        : purpose === 'unified-import'
          ? await this.gptContextExporter.exportUnifiedImportContext(
              user.sub,
              id,
            )
          : await this.gptContextExporter.export(user.sub, id);
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    response.send(buffer);
  }

  @Delete(':id') async remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'channels.deleteAny');
    return this.service.remove(user.sub, id);
  }

  @Post(':id/sync-now') async syncNow(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SyncNowDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.syncNow(user.sub, id, dto);
  }

  @Post(':id/sync-now-stream') async syncNowStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SyncNowDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.streamBulkAction(
      res,
      (onProgress) => this.service.syncNow(user.sub, id, dto, onProgress),
      'telegram_channel.sync_now_stream',
    );
  }

  @Post(':id/sync/historical') async syncHistorical(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: HistoricalSyncDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.syncHistorical(user.sub, id, dto);
  }

  @Post(':id/sync/deep') async deepSync(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: DeepSyncDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.deepSync(user.sub, id, dto);
  }

  @Post(':id/sync-posts-metrics')
  async syncPostsMetrics(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SyncPostsMetricsDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.syncPostsMetrics(user.sub, id, dto);
  }

  @Post(':id/sync-stats')
  async syncStats(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SyncChannelStatsDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.syncBroadcastStats(user.sub, id, dto);
  }

  @Get(':id/stats-snapshots')
  statsSnapshots(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.channelStatsSnapshots(
      user.sub,
      id,
      Number(limit || 20),
    );
  }

  @Get(':id/sources')
  sources(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.channelSources(user.sub, id);
  }

  @Get(':id/publishing-capabilities')
  publishingCapabilities(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.publishingCapabilities(user.sub, id);
  }

  @Get(':id/analytics-sources')
  analyticsSources(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.analyticsSources(user.sub, id);
  }

  @Get(':id/analytics') analytics(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.analytics(user.sub, id, from, to);
  }

  @Get(':id/invite-links') inviteLinks(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramChannelInviteLinksQueryDto,
  ) {
    return this.service.inviteLinks(user.sub, id, query);
  }

  @Get(':id/invite-links/select') inviteLinksForSelect(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramChannelInviteLinksQueryDto,
  ) {
    return this.service.inviteLinksForSelect(user.sub, id, query);
  }

  @Get(':id/invite-links/:inviteLinkId/history')
  inviteLinkHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('inviteLinkId') inviteLinkId: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.inviteLinkHistory(
      user.sub,
      id,
      inviteLinkId,
      Number(limit || 120),
    );
  }

  @Get(':id/promos')
  promos(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.promosByChannel(user.sub, id);
  }

  @Get(':id/posts')
  posts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramChannelPostsQueryDto,
  ) {
    return this.service.posts(user.sub, id, query);
  }

  @Get(':id/posts/select')
  publishedPostsForSelect(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.publishedPostsForSelect(user.sub, id);
  }

  @Patch(':channelId/posts/:postId/manual-metrics')
  async updatePostManualMetrics(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() dto: UpdateTelegramPostManualMetricsDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.updatePostManualMetrics(
      user.sub,
      channelId,
      postId,
      dto,
    );
  }
}
