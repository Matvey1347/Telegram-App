import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramExpiredNativeDuplicateDto } from './telegram-expired-native-duplicate.dto';
import { TelegramExpiredNativeDuplicateService } from './telegram-expired-native-duplicate.service';
import { TelegramMissingNativeDuplicateDto } from './telegram-missing-native-duplicate.dto';
import { TelegramMissingNativeDuplicateService } from './telegram-missing-native-duplicate.service';
import { TelegramLegacyWithdrawalDto } from './telegram-legacy-withdrawal.dto';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-channels/:channelId/managed-posts/:postId/operator-legacy-withdrawal',
)
export class TelegramLegacyWithdrawalController {
  constructor(
    private readonly withdrawal: TelegramLegacyWithdrawalService,
    private readonly expiredDuplicate: TelegramExpiredNativeDuplicateService,
    private readonly missingDuplicate: TelegramMissingNativeDuplicateService,
  ) {}

  @Get('expired-duplicate')
  @Header('Cache-Control', 'no-store')
  previewExpiredDuplicate(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Query('publishedId') publishedId: string,
  ) {
    return this.expiredDuplicate.preview(
      user.sub,
      channelId,
      postId,
      publishedId,
    );
  }

  @Post('expired-duplicate')
  withdrawExpiredDuplicate(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramExpiredNativeDuplicateDto,
  ) {
    return this.expiredDuplicate.withdraw(user.sub, channelId, postId, input);
  }

  @Get('missing-duplicate')
  @Header('Cache-Control', 'no-store')
  previewMissingDuplicate(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Query('publishedPostId') publishedPostId: string,
  ) {
    return this.missingDuplicate.preview(
      user.sub,
      channelId,
      postId,
      publishedPostId,
    );
  }

  @Post('missing-duplicate')
  retireMissingDuplicate(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramMissingNativeDuplicateDto,
  ) {
    return this.missingDuplicate.retire(user.sub, channelId, postId, input);
  }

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
