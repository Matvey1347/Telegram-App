import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  TelegramPublicationAdTopQueryDto,
  TelegramPublicationPostsUnderTopsDto,
  TelegramPublicationBatchOccurrenceQueryDto,
  TelegramPublicationOccurrenceQueryDto,
  TelegramPublicationPlanCalendarQueryDto,
  TelegramPublicationScheduleAssignmentInputDto,
  TelegramPublicationScheduleInputDto,
} from './telegram-publication-schedules.dto';
import { dashboardReadAccess } from '../../operations/dashboard/dashboard-surface';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-publication-schedules')
export class TelegramPublicationSchedulesController {
  constructor(
    private readonly service: TelegramPublicationSchedulesService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Get() list(@CurrentUser() user: JwtUser) {
    return this.service.list(user.sub);
  }
  @Get('dashboard-calendar')
  async dashboardCalendar(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramPublicationBatchOccurrenceQueryDto,
  ) {
    const context = await this.authorization.require(
      user.sub,
      'dashboard.view',
    );
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    return this.service.dashboardCalendar(
      user.sub,
      query,
      { sales: access.sales === true, promotions: access.traffic === true },
    );
  }
  @Get('calendar') calendar(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramPublicationPlanCalendarQueryDto,
  ) {
    return this.service.calendar(user.sub, query);
  }
  @Get('occurrences') async occurrences(
    @CurrentUser() user: JwtUser,
    @Query() query: TelegramPublicationBatchOccurrenceQueryDto,
  ) {
    const context = await this.authorization.context(user.sub);
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    return this.service.occurrencesByChannels(
      user.sub,
      query,
      true,
      access.sales === true,
    );
  }
  /** A read; the list of placements does not fit a query string. */
  @Post('posts-under-tops') async postsUnderTops(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramPublicationPostsUnderTopsDto,
  ) {
    const context = await this.authorization.context(user.sub);
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    return this.service.postsUnderTops(
      user.sub,
      dto.ads,
      access.sales === true && access.traffic === true,
    );
  }
  @Post() async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramPublicationScheduleInputDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.create(user.sub, dto);
  }
  @Patch(':id') async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: TelegramPublicationScheduleInputDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.update(user.sub, id, dto);
  }
  @Delete(':id') async remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.remove(user.sub, id);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/publication-schedule')
export class TelegramChannelPublicationScheduleController {
  constructor(
    private readonly service: TelegramPublicationSchedulesService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Get('occurrences') occurrences(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Query() query: TelegramPublicationOccurrenceQueryDto,
  ) {
    return this.service.occurrences(user.sub, channelId, query);
  }
  @Get('ad-top') adTop(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Query() query: TelegramPublicationAdTopQueryDto,
  ) {
    return this.service.adTop(user.sub, channelId, query.at);
  }
  @Get() get(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
  ) {
    return this.service.assignment(user.sub, channelId);
  }
  @Put() async put(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: TelegramPublicationScheduleAssignmentInputDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.assign(user.sub, channelId, dto);
  }
}
