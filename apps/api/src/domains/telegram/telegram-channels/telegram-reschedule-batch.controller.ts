import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramRescheduleBatchService } from './telegram-reschedule-batch.service';
class BatchRescheduleCommandDto {
  @IsString()
  @MaxLength(64)
  clientCommandId!: string;
}
@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/managed-posts/reschedule-operations')
export class TelegramRescheduleBatchController {
  constructor(private readonly batches: TelegramRescheduleBatchService) {}
  @Post()
  @HttpCode(202)
  admit(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() input: BatchRescheduleCommandDto,
  ) {
    return this.batches.admit(user.sub, channelId, input.clientCommandId);
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: JwtUser, @Param('channelId') channelId: string) {
    return this.batches.list(user.sub, channelId);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('id') id: string,
    @Query('offset') offset?: string,
  ) {
    const pageOffset = offset === undefined ? 0 : Number(offset);
    if (
      !Number.isSafeInteger(pageOffset) ||
      pageOffset < 0 ||
      pageOffset > 10_000_000
    )
      throw new BadRequestException('Invalid result offset');
    return this.batches.detail(user.sub, channelId, id, pageOffset);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('id') id: string,
  ) {
    return this.batches.cancel(user.sub, channelId, id);
  }
}
