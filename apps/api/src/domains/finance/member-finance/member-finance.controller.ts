import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { MemberFinanceDisplayQueryDto, SettleCommissionDto } from './dto';
import { MemberFinanceService } from './member-finance.service';
import { MemberFinanceReadService } from './member-finance-read.service';

@UseGuards(JwtAuthGuard)
@Controller('member-finance')
export class MemberFinanceController {
  constructor(
    private readonly service: MemberFinanceService,
    private readonly reads: MemberFinanceReadService,
  ) {}

  @Get('summaries')
  summaries(@CurrentUser() user: JwtUser, @Query() query: MemberFinanceDisplayQueryDto) {
    return this.reads.summaries(user.sub, query.displayCurrency);
  }

  @Get(':memberId')
  details(@CurrentUser() user: JwtUser, @Param('memberId') memberId: string, @Query() query: MemberFinanceDisplayQueryDto) {
    return this.reads.details(user.sub, memberId, query.displayCurrency);
  }

  @Post(':memberId/pay')
  pay(
    @CurrentUser() user: JwtUser,
    @Param('memberId') memberId: string,
    @Body() dto: SettleCommissionDto,
  ) {
    return this.service.payCommission(user.sub, memberId, dto);
  }

  @Post(':memberId/invest-salary')
  investSalary(
    @CurrentUser() user: JwtUser,
    @Param('memberId') memberId: string,
    @Body() dto: SettleCommissionDto,
  ) {
    return this.service.investCommission(user.sub, memberId, dto);
  }
}
