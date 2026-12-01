import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { DashboardRequestPriceDto } from './dashboard-request-price.dto';
import { DashboardService } from './dashboard.service';

@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private service: DashboardService) {}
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
