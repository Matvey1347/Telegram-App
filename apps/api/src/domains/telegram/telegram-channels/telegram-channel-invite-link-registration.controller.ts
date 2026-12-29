import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramInviteLinkRegistrationService } from './telegram-invite-link-registration.service';
import { TelegramInviteLinkMaintenanceService } from './telegram-invite-link-maintenance.service';

/** Links are made where they are used: channels, posts, purchases, sales and bot ads. */
const INVITE_LINK_WRITE_KEYS = [
  'channels',
  'posts',
  'advertising',
  'adSales.sales',
  'bots',
].flatMap((feature) =>
  ['create', 'editOwn', 'editAny', 'manage'].map(
    (action) => `${feature}.${action}`,
  ),
);

class RegisterTelegramChannelInviteLinkDto {
  @IsString() @MaxLength(512) url!: string;
}

class CreateTelegramChannelInviteLinkDto {
  @IsString() @MaxLength(256) title!: string;
  @IsOptional() @IsString() mtprotoAccountId?: string;
  @IsOptional() @IsBoolean() requestNeeded?: boolean;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) usageLimit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) monthlyFeeStars?: number;
}

class RefreshTelegramChannelInviteLinksDto {
  @IsString() @MaxLength(128) mtprotoAccountId!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelInviteLinkRegistrationController {
  constructor(
    private readonly registration: TelegramInviteLinkRegistrationService,
    private readonly maintenance: TelegramInviteLinkMaintenanceService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get(':id/invite-links/accounts')
  accounts(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('includeUnavailable') includeUnavailable?: string,
  ) {
    return this.registration.accounts(
      user.sub,
      id,
      includeUnavailable === 'true',
    );
  }

  @Post(':id/invite-links/register')
  async register(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: RegisterTelegramChannelInviteLinkDto,
  ) {
    await this.authorization.requireAny(user.sub, INVITE_LINK_WRITE_KEYS);
    return this.registration.register(user.sub, id, dto.url);
  }

  @Post(':id/invite-links/create')
  async create(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramChannelInviteLinkDto,
  ) {
    await this.authorization.requireAny(user.sub, INVITE_LINK_WRITE_KEYS);
    return this.registration.create(user.sub, id, dto);
  }

  @Post(':id/invite-links/refresh-inactive')
  async refreshInactive(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: RefreshTelegramChannelInviteLinksDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.maintenance.refreshInactive(user.sub, id, dto.mtprotoAccountId);
  }
}
