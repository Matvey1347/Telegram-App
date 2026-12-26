import { TelegramCrmManualSendIntentService } from './telegram-crm-manual-send-intent.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmHistoryService } from './telegram-crm-history.service';
import {
  ImportCrmHistoryDto,
  MarkCrmConversationReadDto,
  SendCrmManualMessageDto,
  UpdateCrmConversationNotificationsDto,
} from './telegram-crm-inbox.dto';
import { TelegramCrmUnansweredFollowUpService } from './telegram-crm-unanswered-follow-up.service';
import { TelegramCrmScheduleSyncService } from './telegram-crm-schedule-sync.service';
import { TelegramCrmInitialSyncService } from './telegram-crm-initial-sync.service';
import { TelegramCrmManualSendService } from './telegram-crm-manual-send.service';
import { TelegramCrmReadService } from './telegram-crm-read.service';
import { localCrmManualSendEnabled } from '../../../config/local-readonly-mtproto';

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm')
export class TelegramCrmRuntimeController {
  constructor(
    private readonly initialSync: TelegramCrmInitialSyncService,
    private readonly history: TelegramCrmHistoryService,
    private readonly sends: TelegramCrmManualSendService,
    private readonly reads: TelegramCrmReadService,
    private readonly intents: TelegramCrmManualSendIntentService,
    private readonly scheduleSync: TelegramCrmScheduleSyncService,
    private readonly unansweredFollowUp: TelegramCrmUnansweredFollowUpService,
  ) {}

  @Post('accounts/:accountId/initial-sync')
  syncAccount(
    @CurrentUser() user: JwtUser,
    @Param('accountId') accountId: string,
  ) {
    return this.initialSync.run(user.sub, accountId);
  }

  @Post('accounts/:accountId/scheduled-sync')
  syncScheduled(
    @CurrentUser() user: JwtUser,
    @Param('accountId') accountId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.scheduleSync.sync(user.sub, accountId, cursor);
  }

  @Get('follow-up/unanswered')
  listUnanswered(
    @CurrentUser() user: JwtUser,
    @Query('workspaceId') workspaceId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.unansweredFollowUp.list(user.sub, workspaceId, cursor);
  }

  @Post('conversations/:id/messages')
  send(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SendCrmManualMessageDto,
  ) {
    return this.sends.send(user.sub, id, dto);
  }

  @Post('conversations/:id/local-chat-messages')
  async sendLocalChat(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SendCrmManualMessageDto,
  ) {
    if (
      !localCrmManualSendEnabled() ||
      dto.followUpWaterline ||
      dto.clientIdempotencyKey?.trim().startsWith('follow-up:')
    )
      throw new ServiceUnavailableException('TELEGRAM_TRANSPORT_DISABLED');
    return this.sends.send(user.sub, id, dto, true);
  }

  @Get('conversations/:id/manual-send-receipt')
  receipt(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('clientIdempotencyKey') key: string,
  ) {
    return this.intents.lookup(user.sub, id, key);
  }

  @Get('conversations/:id/presence')
  presence(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.reads.peerPresence(user.sub, id);
  }

  @Get('conversations/:id/notifications')
  getNotifications(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.reads.notificationSettings(user.sub, id);
  }

  @Post('conversations/:id/notifications')
  updateNotifications(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmConversationNotificationsDto,
  ) {
    return this.reads.notificationSettings(user.sub, id, dto.muteSeconds);
  }

  @Post('conversations/:id/read')
  markRead(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto?: MarkCrmConversationReadDto,
  ) {
    return this.reads.markRead(user.sub, id, dto?.maxTelegramMessageId);
  }

  @Post('conversations/:id/history')
  importHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportCrmHistoryDto,
  ) {
    return this.history.import(user.sub, id, dto);
  }
}
