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
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { CrossPromotionDirectOperationsService } from './cross-promotion-direct-operations.service';
import { DIRECT_PROMOTION_DUE_KEY } from './cross-promotion-direct-worker.service';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CreateCrossPromotionPlanDto } from './dto';

class StartDirectOperationDto {
  @IsUUID('4') clientCommandId!: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => CreateCrossPromotionPlanDto)
  plan!: CreateCrossPromotionPlanDto;
}

@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans/direct-operations')
export class CrossPromotionDirectOperationsController {
  constructor(
    private readonly plans: CrossPromotionPlansService,
    private readonly operations: CrossPromotionDirectOperationsService,
  ) {}

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async admit(
    @CurrentUser() user: JwtUser,
    @Body() input: StartDirectOperationDto,
  ) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot process production Direct promotions.',
      );
    const operation = await this.plans.admitDirectScheduling(
      user.sub,
      input.clientCommandId,
      input.plan,
    );
    notifyScheduledTaskDueWorkChanged(DIRECT_PROMOTION_DUE_KEY);
    return operation;
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  history(@CurrentUser() user: JwtUser) {
    return this.operations.history(user.sub);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.operations.detail(user.sub, id);
  }

  @Post(':id/check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  check(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.operations.check(user.sub, id);
  }
}
