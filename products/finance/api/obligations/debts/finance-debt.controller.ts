import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  FinanceDebtInputDto,
  FinanceDebtQueryDto,
  FinanceDebtOffsetDto,
  FinanceDebtSettlementDto,
  FinanceSharedExpenseInputDto,
} from '@consumer-finance/api/obligations/finance-obligation.dto';
import { FinanceConsumerRequestService } from '@consumer-finance/api/http/finance-consumer-request.service';
import { FinanceDebtService } from '@consumer-finance/api/obligations/debts/finance-debt.service';

@Controller('finance-bots/:botId/debts')
export class FinanceDebtController {
  constructor(
    private readonly requests: FinanceConsumerRequestService,
    private readonly debts: FinanceDebtService,
  ) {}

  @Get()
  list(
    @Param('botId') botId: string,
    @Req() request: Request,
    @Query() query: FinanceDebtQueryDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.list(session.profileId, query);
  }

  @Post()
  create(
    @Param('botId') botId: string,
    @Req() request: Request,
    @Body() input: FinanceDebtInputDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.create(session.profileId, input);
  }

  @Post('shared-expense')
  createSharedExpense(
    @Param('botId') botId: string,
    @Req() request: Request,
    @Body() input: FinanceSharedExpenseInputDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.createSharedExpense(session.profileId, input);
  }

  @Patch('shared-expense/:transactionId')
  updateSharedExpense(
    @Param('botId') botId: string,
    @Param('transactionId') transactionId: string,
    @Req() request: Request,
    @Body() input: FinanceSharedExpenseInputDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.createSharedExpense(session.profileId, input, transactionId);
  }

  @Delete('shared-expense/:transactionId')
  deleteSharedExpenseTransaction(
    @Param('botId') botId: string,
    @Param('transactionId') transactionId: string,
    @Req() request: Request,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.removeSharedExpenseTransaction(session.profileId, transactionId);
  }

  @Patch(':id')
  update(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Req() request: Request,
    @Body() input: FinanceDebtInputDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.update(session.profileId, id, input);
  }

  @Delete(':id')
  remove(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Req() request: Request,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.remove(session.profileId, id);
  }

  @Delete(':id/shared-expenses/:transactionId')
  removeSharedExpense(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Param('transactionId') transactionId: string,
    @Req() request: Request,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.removeSharedExpense(session.profileId, id, transactionId);
  }

  @Post(':id/offset')
  offset(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Req() request: Request,
    @Body() input: FinanceDebtOffsetDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.offset(session.profileId, id, input);
  }

  @Post(':id/settle')
  settle(
    @Param('botId') botId: string,
    @Param('id') id: string,
    @Req() request: Request,
    @Body() input: FinanceDebtSettlementDto,
  ) {
    const session = this.requests.authenticate(botId, request);
    return this.debts.settle(session.profileId, id, input);
  }
}
