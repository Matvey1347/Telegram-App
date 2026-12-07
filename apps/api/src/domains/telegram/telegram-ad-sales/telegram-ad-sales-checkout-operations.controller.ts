import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDefined, IsUUID, ValidateNested } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { CreateTelegramAdSaleCheckoutDto } from './dto';
import { TelegramAdSalesCheckoutOperationsService } from './telegram-ad-sales-checkout-operations.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesCheckoutWorker } from './telegram-ad-sales-checkout-worker.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

class CreateCheckoutOperationDto {
  @IsUUID('4') clientCommandId!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => CreateTelegramAdSaleCheckoutDto)
  checkout!: CreateTelegramAdSaleCheckoutDto;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/checkout-operations')
export class TelegramAdSalesCheckoutOperationsController {
  constructor(
    private readonly checkout: TelegramAdSalesCheckoutService,
    private readonly operations: TelegramAdSalesCheckoutOperationsService,
    private readonly worker: TelegramAdSalesCheckoutWorker,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async admit(
    @CurrentUser() user: JwtUser,
    @Body() input: CreateCheckoutOperationDto,
  ) {
    await this.access.requireCreate(user.sub, !input.checkout.financeSkipped);
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot process production checkout commands.',
      );
    const accepted = await wakeAfterDurableAdmission(
      () => this.checkout.admitOperation(user.sub, input.clientCommandId, input.checkout),
      () => this.worker.wake(),
    );
    void accepted.refreshAdvertiser?.().catch(() => undefined);
    return this.operations.detailForActor(user.sub, accepted.id);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async history(@CurrentUser() user: JwtUser) {
    const { workspaceId } = await this.access.requireCheckoutHistory(user.sub);
    return this.operations.history(user.sub, workspaceId);
  }

  @Get(':operationId')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @CurrentUser() user: JwtUser,
    @Param('operationId', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const { workspaceId } = await this.access.requireCheckoutHistory(user.sub);
    return this.operations.detail(user.sub, workspaceId, id);
  }

  @Post(':operationId/check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async check(
    @CurrentUser() user: JwtUser,
    @Param('operationId', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    const { workspaceId } = await this.access.requireCheckoutHistory(user.sub);
    const operation = await this.operations.detail(user.sub, workspaceId, id);
    await this.access.requireSale(user.sub, operation.saleId, 'edit');
    return this.operations.check(user.sub, workspaceId, id, operation.saleId);
  }
}
