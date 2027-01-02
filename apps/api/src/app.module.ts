import { LeadAgentModule } from './domains/operations/lead-agent/lead-agent.module';
import { SalesAgentModule } from './domains/operations/sales-agent/sales-agent.module';
import { FinanceAgentModule } from './domains/operations/finance-agent/finance-agent.module';
import { TelegramClientSearchAgentModule } from './domains/telegram/telegram-client-search-agent/telegram-client-search-agent.module';
import { TelegramContentAgentModule } from './domains/telegram/telegram-content-agent/telegram-content-agent.module';
import { AgentsModule } from './domains/operations/agents/agents.module';
import { AiModule } from './domains/operations/ai/ai.module';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { loadFinanceLocalSupportConfig } from './config/finance-local-support-config';
import { ScheduleModule } from '@nestjs/schedule';
import { AccountsModule } from './domains/finance/accounts/accounts.module';
import { AdCampaignsModule } from './domains/growth/ad-campaigns/ad-campaigns.module';
import { AdHypothesesModule } from './domains/growth/ad-hypotheses/ad-hypotheses.module';
import { MutualPromotionFoldersModule } from './domains/growth/mutual-promotion-folders/mutual-promotion-folders.module';
import { CrossPromotionPlansModule } from './domains/growth/cross-promotion-plans/cross-promotion-plans.module';
import { AppController } from './app.controller';
import { AuthModule } from './domains/identity/auth/auth.module';
import { CommonModule } from './common/common.module';
import { DashboardModule } from './domains/operations/dashboard/dashboard.module';
import { InvestmentsModule } from './domains/finance/investments/investments.module';
import { CurrenciesModule } from './domains/finance/currencies/currencies.module';
import { PrismaModule } from './prisma/prisma.module';
import { PromosModule } from './domains/growth/promos/promos.module';
import { TelegramChannelsModule } from './domains/telegram/telegram-channels/telegram-channels.module';
import { TelegramChannelNetworksModule } from './domains/telegram/telegram-channel-networks/telegram-channel-networks.module';
import { TransactionsModule } from './domains/finance/transactions/transactions.module';
import { TransfersModule } from './domains/finance/transfers/transfers.module';
import { FinanceCategoriesModule } from './domains/finance/finance-categories/finance-categories.module';
import { GlobalSearchModule } from './domains/operations/global-search/global-search.module';
import { WorkspaceMembersModule } from './domains/workspace/workspace-members/workspace-members.module';
import { WorkspaceRolesModule } from './domains/workspace/workspace-roles/workspace-roles.module';
import { AccountModule } from './domains/identity/account/account.module';
import { TelegramSyncModule } from './domains/telegram/telegram-sync/telegram-sync.module';
import { TelegramUserAccountsModule } from './domains/telegram/telegram-user-accounts/telegram-user-accounts.module';
import { TelegramBotsModule } from './domains/telegram/telegram-bots/telegram-bots.module';
import { WorkspaceCreativesModule } from './domains/workspace/workspace-creatives/workspace-creatives.module';
import { WorkspacesModule } from './domains/workspace/workspaces/workspaces.module';
import { IconsModule } from './domains/operations/icons/icons.module';
import { ResponseCacheInterceptor } from './common/response-cache.interceptor';
import { RequestContextModule } from './common/request-context/request-context.module';
import { RequestContextMiddleware } from './common/request-context/request-context.middleware';
import { ApplicationLogsModule } from './domains/operations/application-logs/application-logs.module';
import { StreamModule } from './common/stream/stream.module';
import { TelegramAdSalesModule } from './domains/telegram/telegram-ad-sales/telegram-ad-sales.module';
import { ScheduledTasksModule } from './domains/operations/scheduled-tasks/scheduled-tasks.module';
import { OperationsShutdownService } from './domains/operations/operations-shutdown.service';
import { TelegramSystemBotModule } from './domains/telegram/telegram-system-bot/telegram-system-bot.module';
import { BotBillingModule } from './domains/telegram/bot-billing/bot-billing.module';
import { TelegramCustomEmojiModule } from './domains/telegram/telegram-custom-emoji/telegram-custom-emoji.module';
import { TrashModule } from './domains/operations/trash/trash.module';
import { WorkspaceJobsModule } from './domains/operations/workspace-jobs/workspace-jobs.module';
import { TelegramCrmModule } from './domains/telegram/telegram-crm/telegram-crm.module';
import { OperationsNotificationsModule } from './domains/operations/notifications/operations-notifications.module';
import { MemberFinanceModule } from './domains/finance/member-finance/member-finance.module';
import { TelegramChannelMessageTemplatesModule } from './domains/telegram/telegram-channel-message-templates/telegram-channel-message-templates.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
      load: [loadFinanceLocalSupportConfig],
    }),
    ScheduleModule.forRoot(),
    RequestContextModule,
    StreamModule,
    PrismaModule,
    CommonModule,
    ApplicationLogsModule,
    AuthModule,
    AccountsModule,
    InvestmentsModule,
    CurrenciesModule,
    TransactionsModule,
    TransfersModule,
    TelegramChannelsModule,
    TelegramChannelMessageTemplatesModule,
    TelegramChannelNetworksModule,
    PromosModule,
    AdCampaignsModule,
    AdHypothesesModule,
    MutualPromotionFoldersModule,
    CrossPromotionPlansModule,
    DashboardModule,
    GlobalSearchModule,
    FinanceCategoriesModule,
    WorkspaceMembersModule,
    WorkspaceRolesModule,
    AccountModule,
    TelegramSyncModule,
    TelegramUserAccountsModule,
    TelegramBotsModule,
    WorkspacesModule,
    WorkspaceCreativesModule,
    IconsModule,
    TelegramAdSalesModule,
    TelegramCrmModule,
    OperationsNotificationsModule,
    AiModule,
    AgentsModule,
    TelegramContentAgentModule,
    LeadAgentModule,
    FinanceAgentModule,
    SalesAgentModule,
    TelegramClientSearchAgentModule,
    MemberFinanceModule,
    ScheduledTasksModule,
    TelegramSystemBotModule,
    BotBillingModule,
    TelegramCustomEmojiModule,
    TrashModule,
    WorkspaceJobsModule,
  ],
  controllers: [AppController],
  providers: [
    OperationsShutdownService,
    { provide: APP_INTERCEPTOR, useClass: ResponseCacheInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*path');
  }
}
