import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramLegacyWithdrawalDto } from './telegram-legacy-withdrawal.dto';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-channels/:channelId/managed-posts/:postId/operator-legacy-withdrawal',
)
export class TelegramLegacyWithdrawalController {
  constructor(private readonly withdrawal: TelegramLegacyWithdrawalService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  preview(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
  ) {
    return this.withdrawal.preview(user.sub, channelId, postId);
  }

  @Post()
  withdraw(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramLegacyWithdrawalDto,
  ) {
    return this.withdrawal.withdraw(user.sub, channelId, postId, input);
  }
}
