import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import {
  Confirm2faPasswordDto,
  ConfirmLoginCodeDto,
  CreateTelegramUserAccountDto,
  ImportUserAccountChannelsDto,
  ImportUserAccountChannelsJobDto,
  StartLoginDto,
  UpdateTelegramUserAccountDto,
} from './dto';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';
import { TelegramUserAccountChannelsAdmissionService } from './telegram-user-account-channels-admission.service';
import { TelegramUserAccountsGuard } from './telegram-user-accounts.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';

@UseGuards(JwtAuthGuard, TelegramUserAccountsGuard)
@Controller('telegram-user-accounts')
export class TelegramUserAccountsController {
  constructor(
    private readonly service: TelegramUserAccountsService,
    private readonly streamResponse: StreamResponseService,
    private readonly channelsAdmission: TelegramUserAccountChannelsAdmissionService,
  ) {}

  private async streamAction<TItem>(
    res: Response,
    action: (
      onProgress: (item: TItem, current: number, total: number) => void,
      signal: AbortSignal,
    ) => Promise<unknown>,
    eventPrefix: string,
    persistLifecycleLogs = true,
  ) {
    return this.streamResponse.stream(res, {
      eventPrefix,
      action,
      persistLifecycleLogs,
    });
  }

  @Get() findAll(@CurrentUser() user: JwtUser) {
    return this.service.findAll(user.sub);
  }
  @Get(':id/channels') channels(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.channels(user.sub, id);
  }
  @Get(':id') findOne(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }
  @Post() create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramUserAccountDto,
  ) {
    return this.service.create(user.sub, dto);
  }
  @Patch(':id') update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramUserAccountDto,
  ) {
    return this.service.update(user.sub, id, dto);
  }
  @Delete(':id') remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.remove(user.sub, id);
  }

  @Post(':id/login/start') startLogin(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: StartLoginDto,
  ) {
    return this.service.startLogin(user.sub, id, dto);
  }
  @Post(':id/login/code') confirmCode(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ConfirmLoginCodeDto,
  ) {
    return this.service.confirmCode(user.sub, id, dto);
  }
  @Post(':id/login/password') confirmPassword(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: Confirm2faPasswordDto,
  ) {
    return this.service.confirmPassword(user.sub, id, dto);
  }
  @Post(':id/login/qr-stream') qrLoginStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    return this.streamAction(
      res,
      (onProgress, signal) =>
        this.service.loginWithQr(
          user.sub,
          id,
          (item) => onProgress(item, 1, 1),
          signal,
        ),
      'telegram_user_account.qr_login_stream',
      false,
    );
  }
  @Post(':id/check') check(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.check(user.sub, id, true);
  }
  @Post(':id/sync-dialogs') syncDialogs(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.syncDialogs(user.sub, id, undefined, true);
  }
  @Post(':id/sync-dialogs-stream') syncDialogsStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    return this.streamAction(
      res,
      (onProgress) => this.service.syncDialogs(user.sub, id, onProgress, true),
      'telegram_user_account.sync_dialogs_stream',
    );
  }
  @Post(':id/channels/import') importChannels(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportUserAccountChannelsDto,
  ) {
    return this.service.importChannels(user.sub, id, dto);
  }
  @Post(':id/channels/import-jobs')
  @HttpCode(202)
  admitChannels(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportUserAccountChannelsJobDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.channelsAdmission.admit(user.sub, id, dto, key);
  }
  @Post(':id/channels/import-stream') importChannelsStream(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ImportUserAccountChannelsDto,
    @Res() res: Response,
  ) {
    return this.streamAction(
      res,
      (onProgress) =>
        this.service.importChannels(user.sub, id, dto, onProgress),
      'telegram_user_account.import_channels_stream',
    );
  }
}
