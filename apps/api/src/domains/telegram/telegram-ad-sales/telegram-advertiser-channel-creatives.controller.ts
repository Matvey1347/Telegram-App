import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import type { TelegramAdvertiserChannelCreatives } from '@telegram-system/shared';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { TelegramAdvertiserChannelCreativesService } from './telegram-advertiser-channel-creatives.service';
import { UpdateChannelPromoTypeDto } from './telegram-advertiser-links.dto';

/** The leads creatives of one client channel; the same CRM rights as the channel itself. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/channels/:channelId/creatives')
export class TelegramAdvertiserChannelCreativesController {
  constructor(
    private readonly creatives: TelegramAdvertiserChannelCreativesService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  @Get()
  async read(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ): Promise<TelegramAdvertiserChannelCreatives> {
    await this.authorization.requireReadContact(user.sub, id);
    const [creatives, canEdit] = await Promise.all([
      this.creatives.read(user.sub, id, channelId),
      this.authorization.requireEditContact(user.sub, id).then(
        () => true,
        (error: unknown) => {
          if (error instanceof ForbiddenException) return false;
          throw error;
        },
      ),
    ]);
    return { ...creatives, canEdit };
  }

  @Patch()
  async setType(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
    @Body() dto: UpdateChannelPromoTypeDto,
  ): Promise<TelegramAdvertiserChannelCreatives> {
    await this.authorization.requireEditContact(user.sub, id);
    return {
      ...(await this.creatives.setType(user.sub, id, channelId, dto.promoType)),
      canEdit: true,
    };
  }
}
