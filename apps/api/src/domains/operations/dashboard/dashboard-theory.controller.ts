import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import type { DashboardTheoryOutcome } from '@telegram-system/shared';
import { DashboardTheoryService } from './dashboard-theory.service';

class StartTheoryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startedOn!: string;
}

class CreateTheoryDto extends StartTheoryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title!: string;
}

class CompleteTheoryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endedOn!: string;

  @IsIn(['SUCCESS', 'FAILURE'])
  outcome!: DashboardTheoryOutcome;
}

@UseGuards(JwtAuthGuard)
@Controller('dashboard/theories')
export class DashboardTheoryController {
  constructor(private readonly service: DashboardTheoryService) {}

  @Get()
  list(@CurrentUser() user: JwtUser) {
    return this.service.list(user.sub);
  }

  @Get('intake-test')
  intakeTest(
    @CurrentUser() user: JwtUser,
    @Query('channels') channels?: string,
    @Query('since') since?: string,
  ) {
    return this.service.intakeTest(user.sub, channels, since);
  }

  @Get('intake-table')
  intakeTable(@CurrentUser() user: JwtUser) {
    return this.service.intakeTable(user.sub);
  }

  @Post()
  create(@CurrentUser() user: JwtUser, @Body() dto: CreateTheoryDto) {
    return this.service.create(user.sub, dto);
  }

  @Post(':id/start')
  setStart(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: StartTheoryDto,
  ) {
    return this.service.setStart(user.sub, id, dto.startedOn);
  }

  @Post(':id/complete')
  complete(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CompleteTheoryDto,
  ) {
    return this.service.complete(user.sub, id, dto);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.reopen(user.sub, id);
  }
}
