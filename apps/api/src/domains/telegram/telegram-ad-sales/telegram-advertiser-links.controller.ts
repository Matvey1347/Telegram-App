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
import {
  CreateTelegramAdvertiserLinkDto,
  UpdateTelegramAdvertiserLinkDto,
} from './telegram-advertiser-links.dto';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';

/** A client's links; the same CRM rights as the rest of the client. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/links')
export class TelegramAdvertiserLinksController {
  constructor(
    private readonly links: TelegramAdvertiserLinksService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('archived') archived?: string,
    @Query('forSale') forSale?: string,
  ) {
    await this.authorization.requireReadContact(user.sub, id);
    const scope =
      forSale === 'true' && archived !== 'true'
        ? await this.authorization.readScope(user.sub)
        : undefined;
    return this.links.list(
      user.sub,
      id,
      new Date(),
      archived === 'true',
      scope,
    );
  }

  @Post()
  async create(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramAdvertiserLinkDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.create(user.sub, id, dto);
  }

  @Post('regional')
  async createRegional(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramAdvertiserLinkDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.createRegional(user.sub, id, dto);
  }

  @Patch(':linkId')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
    @Body() dto: UpdateTelegramAdvertiserLinkDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.update(user.sub, id, linkId, dto);
  }

  @Post(':linkId/archive')
  async archive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.setArchived(user.sub, id, linkId, true);
  }

  @Post(':linkId/primary')
  async primary(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.setPrimary(user.sub, id, linkId);
  }

  @Post(':linkId/restore')
  async restore(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.setArchived(user.sub, id, linkId, false);
  }

  @Delete(':linkId')
  async remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('linkId') linkId: string,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.links.remove(user.sub, id, linkId);
  }
}
