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
  CreatePostGroupDto,
  ImportPostGroupsDto,
  MovePostChannelDto,
  PostGroupsQueryDto,
  PostIdsDto,
  PublishPostGroupDto,
  ReorderPostGroupDto,
  SchedulePostGroupSequenceDto,
  UpdatePostGroupDto,
} from './dto';
import { TelegramChannelsService } from './telegram-channels.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelPostGroupsController {
  constructor(
    private service: TelegramChannelsService,
    private readonly streamResponse: StreamResponseService,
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

  /** Posts named in a new group leave their old one, which is an edit of both. */
  private async requireGroupCreate(
    userId: string,
    groups: readonly CreatePostGroupDto[] = [],
  ) {
    await this.authorization.require(userId, 'posts.create');
    if (groups.some((group) => group.postIds?.length))
      await this.authorization.require(userId, 'posts.editAny');
  }

  @Get('post-groups')
  postGroups(@CurrentUser() user: JwtUser, @Query() query: PostGroupsQueryDto) {
    return this.service.postGroups(user.sub, query);
  }

  @Post('post-groups')
  async createPostGroup(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreatePostGroupDto,
  ) {
    await this.requireGroupCreate(user.sub, [dto]);
    return this.service.createPostGroup(user.sub, dto);
  }

  @Post('post-groups/import-stream')
  async importPostGroupsStream(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportPostGroupsDto,
    @Res() res: Response,
  ) {
    await this.requireGroupCreate(user.sub, dto.groups);
    return this.streamBulkAction(
      res,
      (onProgress) => this.service.importPostGroups(user.sub, dto, onProgress),
      'telegram_channel.post_groups_import_stream',
    );
  }

  @Get('post-groups/:groupId')
  postGroup(@CurrentUser() user: JwtUser, @Param('groupId') groupId: string) {
    return this.service.postGroup(user.sub, groupId);
  }

  @Patch('post-groups/:groupId')
  async updatePostGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: UpdatePostGroupDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.updatePostGroup(user.sub, groupId, dto);
  }

  @Delete('post-groups/:groupId')
  async deletePostGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.service.deletePostGroup(user.sub, groupId);
  }

  @Post('post-groups/:groupId/posts')
  async addPostsToGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: PostIdsDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.addPostsToGroup(user.sub, groupId, dto);
  }

  @Delete('post-groups/:groupId/posts/:postId')
  async removePostFromGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Param('postId') postId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.removePostFromGroup(user.sub, groupId, postId);
  }

  @Post('post-groups/:groupId/reorder')
  async reorderPostGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: ReorderPostGroupDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.reorderPostGroup(user.sub, groupId, dto);
  }

  @Post('post-groups/:groupId/move-channel')
  async movePostGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: MovePostChannelDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.movePostGroup(user.sub, groupId, dto);
  }

  @Post('post-groups/:groupId/move-channel-stream')
  async movePostGroupStream(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: MovePostChannelDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.movePostGroup(user.sub, groupId, dto, onProgress),
      'telegram_channel.post_group_move_stream',
    );
  }

  @Post('post-groups/:groupId/publish-all')
  async publishPostGroup(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: PublishPostGroupDto,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.service.publishPostGroup(user.sub, groupId, dto);
  }

  @Post('post-groups/:groupId/publish-all-stream')
  async publishPostGroupStream(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: PublishPostGroupDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.publish');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.publishPostGroup(user.sub, groupId, dto, onProgress),
      'telegram_channel.post_group_publish_stream',
    );
  }

  @Post('post-groups/:groupId/reset-drafts')
  async resetPostGroupToDrafts(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.resetPostGroupToDrafts(user.sub, groupId);
  }

  @Post('post-groups/:groupId/reset-drafts-stream')
  async resetPostGroupToDraftsStream(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.resetPostGroupToDrafts(user.sub, groupId, onProgress),
      'telegram_channel.post_group_reset_stream',
    );
  }

  @Post('post-groups/:groupId/schedule-sequence')
  async schedulePostGroupSequence(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: SchedulePostGroupSequenceDto,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.service.schedulePostGroupSequence(user.sub, groupId, dto);
  }

  @Post('post-groups/:groupId/schedule-sequence-stream')
  async schedulePostGroupSequenceStream(
    @CurrentUser() user: JwtUser,
    @Param('groupId') groupId: string,
    @Body() dto: SchedulePostGroupSequenceDto,
    @Res() res: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.schedule');
    return this.streamBulkAction(
      res,
      (onProgress) =>
        this.service.schedulePostGroupSequence(
          user.sub,
          groupId,
          dto,
          onProgress,
        ),
      'telegram_channel.post_group_schedule_sequence_stream',
    );
  }
}
