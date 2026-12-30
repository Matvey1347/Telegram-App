import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmLegacyAuthorizationService } from '../telegram-crm/telegram-crm-legacy-authorization.service';
import { RegionalGridDraftService } from './regional-grid-draft.service';

class InspectRegionalChannelDto {
  @IsString() @MaxLength(512) url!: string;
  @IsString() @MaxLength(160) title!: string;
}

class RegionalGridEntryDto {
  @IsString() @MaxLength(64) entryId!: string;
  @IsString() @MaxLength(160) title!: string;
  @IsString() @MaxLength(160) region!: string;
}

class FinalizeRegionalGridDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RegionalGridEntryDto)
  entries!: RegionalGridEntryDto[];
  @IsInt() @Min(0) primary!: number;
}

class RegionalGridPrimaryDto {
  @IsString() @MaxLength(64) channelId!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/advertisers/:id/regional-grids')
export class RegionalGridController {
  constructor(
    private readonly drafts: RegionalGridDraftService,
    private readonly authorization: TelegramCrmLegacyAuthorizationService,
  ) {}

  @Get()
  async list(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.requireReadContact(user.sub, id);
    return this.drafts.list(user.sub, id);
  }

  @Post('drafts')
  async create(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.drafts.create(user.sub, id);
  }

  @Post('drafts/:draftId/inspect')
  async inspect(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('draftId') draftId: string,
    @Body() dto: InspectRegionalChannelDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.drafts.inspect(user.sub, id, draftId, dto);
  }

  @Post('drafts/:draftId/finalize')
  async finalize(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('draftId') draftId: string,
    @Body() dto: FinalizeRegionalGridDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.drafts.finalize(
      user.sub,
      id,
      draftId,
      dto.entries,
      dto.primary,
    );
  }

  @Patch(':gridId/primary')
  async primary(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('gridId') gridId: string,
    @Body() dto: RegionalGridPrimaryDto,
  ) {
    await this.authorization.requireEditContact(user.sub, id);
    return this.drafts.setPrimary(user.sub, id, gridId, dto.channelId);
  }
}
