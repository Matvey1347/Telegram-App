import { DashboardTheoryController } from './dashboard-theory.controller';
import { DashboardTheoryService } from './dashboard-theory.service';
import { Module } from '@nestjs/common';
import { TelegramChannelsModule } from '../../telegram/telegram-channels/telegram-channels.module';
import { DashboardInsightsReadService } from './dashboard-insights-read.service';
import { DashboardController } from './dashboard.controller';
import { DashboardReadService } from './dashboard-read.service';
import { DashboardComparisonService } from './dashboard-comparison.service';
import { DashboardService } from './dashboard.service';
import { DashboardTodosService } from './dashboard-todos.service';
import { MemberFinanceModule } from '../../finance/member-finance/member-finance.module';

@Module({
  imports: [TelegramChannelsModule, MemberFinanceModule],
  controllers: [DashboardTheoryController, DashboardController],
  providers: [
    DashboardTheoryService,
    DashboardService,
    DashboardComparisonService,
    DashboardTodosService,
    DashboardReadService,
    DashboardInsightsReadService,
  ],
  exports: [DashboardService, DashboardInsightsReadService],
})
export class DashboardModule {}
