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
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { TelegramAdvertiserChannelChoiceService } from './telegram-advertiser-channel-choice.service';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import {
  ChooseTelegramAdvertiserChannelDto,
  CreateTelegramAdvertiserChannelDto,
  UpdateTelegramAdvertiserChannelDto,
  UpdateChannelLeadPriceDto,
} from './telegram-advertiser-links.dto';

/** A client's channels; the same CRM rights as the rest of the client. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/channels')
export class TelegramAdvertiserChannelsController {
  constructor(
    private readonly channels: TelegramAdvertiserChannelsService,
    private readonly choice: TelegramAdvertiserChannelChoiceService,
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

  /** Pictures and subscribers from Telegram's public pages, read apart from the list. */
  @Get('pages')
  async pages(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('channelId') channelId?: string,
  ) {
    await this.authorization.requireReadContact(user.sub, id);
    return this.channels.pages(
      user.sub,
      id,
      typeof channelId === 'string' ? channelId : undefined,
    );
  }

  /** The channels of ours to choose from; also needs the right to accounts. */
  @Get('options')
  async options(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.choice.options(user.sub);
  }

  @Post(':channelId/telegram-channel')
  async choose(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
    @Body() dto: ChooseTelegramAdvertiserChannelDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.choice.choose(user.sub, id, channelId, dto.placementChannelId);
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

  @Post(':channelId/archive')
  async archive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.setArchived(user.sub, id, channelId, true);
  }

  @Patch(':channelId/lead-price')
  async setLeadPrice(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
    @Body() dto: UpdateChannelLeadPriceDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.setLeadPrice(
      user.sub,
      id,
      channelId,
      dto.price,
      dto.currency,
    );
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

  @Delete(':channelId')
  async remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.remove(user.sub, id, channelId);
  }
}

/** The client's own price per lead; the same CRM rights as its channels. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/lead-price')
export class TelegramAdvertiserLeadPriceController {
  constructor(
    private readonly channels: TelegramAdvertiserChannelsService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  @Get()
  async get(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.requireReadContact(user.sub, id);
    return this.channels.clientLeadPrice(user.sub, id);
  }

  @Patch()
  async set(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateChannelLeadPriceDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.channels.setClientLeadPrice(
      user.sub,
      id,
      dto.price,
      dto.currency,
    );
  }
}
