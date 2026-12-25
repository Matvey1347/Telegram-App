import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import {
  CreateTelegramAdvertiserChannelDto,
  UpdateTelegramAdvertiserChannelDto,
} from './telegram-advertiser-links.dto';

/** A client's channels; the same CRM rights as the rest of the client. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/channels')
export class TelegramAdvertiserChannelsController {
  constructor(
    private readonly channels: TelegramAdvertiserChannelsService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('archived') archived?: string,
  ) {
    await this.authorization.requireReadContact(user.sub, id);
    return this.channels.list(user.sub, id, new Date(), archived === 'true');
  }

  @Post()
  async create(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramAdvertiserChannelDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.create(user.sub, id, dto);
  }

  @Patch(':channelId')
  async rename(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
    @Body() dto: UpdateTelegramAdvertiserChannelDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.rename(user.sub, id, channelId, dto.title);
  }

  /** Reads the channel from Telegram again, when a person asks. */
  @Post(':channelId/check')
  async check(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.check(user.sub, id, channelId);
  }

  @Post(':channelId/archive')
  async archive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.setArchived(user.sub, id, channelId, true);
  }

  @Post(':channelId/restore')
  async restore(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.setArchived(user.sub, id, channelId, false);
  }
}
