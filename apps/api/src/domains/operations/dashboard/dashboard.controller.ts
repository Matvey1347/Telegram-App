import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { DashboardRequestPriceDto } from './dashboard-request-price.dto';
import { DashboardPeriodQueryDto } from './dashboard-period-query.dto';
import { DashboardComparisonService } from './dashboard-comparison.service';
import { DashboardService } from './dashboard.service';

@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private service: DashboardService, private readonly comparisons: DashboardComparisonService) {}
  @Get('comparison') comparison(
    @CurrentUser() user: JwtUser,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.comparisons.comparison(user.sub, { dateFrom, dateTo });
  }
  @Get('theory-evidence') theoryEvidence(
    @CurrentUser() user: JwtUser,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.comparisons.theoryEvidence(user.sub, { dateFrom, dateTo });
  }
  @Get('headline') async headline(
    @CurrentUser() user: JwtUser,
    @Query() query: DashboardPeriodQueryDto,
  ) {
    const summary = await this.service.summary(
      user.sub,
      query,
      true,
    );
    const keys = [
      'primaryCurrency',
      'activeSubscribersEstimate',
      'revenuePerActiveSubscriber',
      'incomeForPeriod',
      'incomeBreakdownForPeriod',
      'advertisingRevenueForPeriod',
      'advertisingRevenueRecognitionForPeriod',
      'cashFlowForPeriod',
      'totalBalancePrimary',
      'accountBalances',
      'dashboardRequestPrice',
      'canEditDashboardRequestPrice',
      'displayMoney',
    ] as const;
    return Object.fromEntries(
      keys
        .filter((key) => key in summary)
        .map((key) => [key, summary[key as keyof typeof summary]]),
    );
  }
  @Get('summary') summary(
    @CurrentUser() user: JwtUser,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    return this.service.summary(user.sub, { dateFrom, dateTo });
  }
  @Put('request-price')
  setRequestPrice(
    @CurrentUser() user: JwtUser,
    @Body() price: DashboardRequestPriceDto,
  ) {
    return this.service.setRequestPrice(user.sub, price);
  }
}
