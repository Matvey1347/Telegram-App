import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { TelegramInviteLinkOperationAdmission, TelegramInviteLinkOperationItemInput } from '@telegram-system/shared';
import { CurrentUser, type JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramInviteLinkOperationsService } from './telegram-invite-link-operations.service';

class InviteLinkOperationItemDto implements TelegramInviteLinkOperationItemInput {
  @IsString() @MaxLength(128) channelId!: string;
  @IsString() @MaxLength(32) title!: string;
  @IsOptional() @IsString() @MaxLength(128) mtprotoAccountId?: string;
  @IsOptional() @IsBoolean() requestNeeded?: boolean;
  @IsOptional() @IsISO8601({ strict: true }) @MaxLength(64) expiresAt?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_147_483_647) usageLimit?: number;
  @IsOptional() @IsInt() @Min(1) @Max(2_147_483_647) monthlyFeeStars?: number;
}

class AdmitInviteLinkOperationDto implements TelegramInviteLinkOperationAdmission {
  @IsString() @MaxLength(64) clientCommandId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => InviteLinkOperationItemDto)
  items!: InviteLinkOperationItemDto[];
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/invite-link-operations')
export class TelegramInviteLinkOperationsController {
  constructor(private readonly operations: TelegramInviteLinkOperationsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  admit(@CurrentUser() user: JwtUser, @Body() input: AdmitInviteLinkOperationDto) {
    return this.operations.admit(user.sub, input);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: JwtUser) {
    return this.operations.list(user.sub);
  }

  @Get(':operationId')
  @Header('Cache-Control', 'private, no-store')
  detail(@CurrentUser() user: JwtUser, @Param('operationId', ParseUUIDPipe) operationId: string) {
    return this.operations.detail(user.sub, operationId);
  }

  @Post(':operationId/retry')
  @HttpCode(HttpStatus.OK)
  retry(@CurrentUser() user: JwtUser, @Param('operationId', ParseUUIDPipe) operationId: string) {
    return this.operations.retry(user.sub, operationId);
  }

  @Post(':operationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentUser() user: JwtUser, @Param('operationId', ParseUUIDPipe) operationId: string) {
    return this.operations.cancel(user.sub, operationId);
  }
}
