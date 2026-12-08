import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import type { CrmScheduleSyncCommand } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmScheduleSyncOperations } from './telegram-crm-schedule-sync-operation.service';

class CrmScheduleSyncCommandDto implements CrmScheduleSyncCommand {
  @Matches(/^\d{13}:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
  clientCommandId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 100, { each: true })
  accountIds!: string[];
  @IsOptional()
  @IsIn(['SCHEDULES', 'FULL'])
  mode?: CrmScheduleSyncCommand['mode'];
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm/schedule-sync-operations')
export class TelegramCrmScheduleSyncOperationsController {
  constructor(private readonly operations: TelegramCrmScheduleSyncOperations) {}
  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  admit(
    @CurrentUser() user: JwtUser,
    @Body() input: CrmScheduleSyncCommandDto,
  ) {
    return this.operations.admit(user.sub, input);
  }
  @Get()
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: JwtUser) {
    return this.operations.list(user.sub);
  }
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.operations.detail(user.sub, id);
  }
  @Get(':id/accounts/:accountId/targets')
  @Header('Cache-Control', 'no-store')
  targets(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('accountId') accountId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.operations.targets(user.sub, id, accountId, cursor);
  }
  @Get(':id/accounts/:accountId/history-targets')
  @Header('Cache-Control', 'no-store')
  historyTargets(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('accountId') accountId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.operations.historyTargets(user.sub, id, accountId, cursor);
  }
  @Post(':id/cancel')
  @Header('Cache-Control', 'no-store')
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.operations.cancel(user.sub, id);
  }
}
