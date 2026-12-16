import { Module } from '@nestjs/common';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramUserAccountsGuard } from './telegram-user-accounts.guard';
import { TelegramUserAccountsController } from './telegram-user-accounts.controller';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';
import { TelegramUserAccountLoginFinalizer } from './telegram-user-account-login-finalizer';
import { TelegramUserAccountQrLoginService } from './telegram-user-account-qr-login.service';
import { TelegramUserAccountRemovalService } from './telegram-user-account-removal.service';
import { TelegramUserAccountCapabilityRefreshService } from './telegram-user-account-capability-refresh.service';
import { OperationsNotificationsModule } from '../../operations/notifications/operations-notifications.module';

@Module({
  imports: [TelegramChannelsModule, OperationsNotificationsModule],
  controllers: [TelegramUserAccountsController],
  providers: [
    TelegramUserAccountsGuard,
    TelegramUserAccountsService,
    TelegramMtprotoClient,
    TelegramSourceAccessService,
    TelegramUserAccountLoginFinalizer,
    TelegramUserAccountQrLoginService,
    TelegramUserAccountRemovalService,
    TelegramUserAccountCapabilityRefreshService,
  ],
  exports: [TelegramUserAccountsService],
})
export class TelegramUserAccountsModule {}
