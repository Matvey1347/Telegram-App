import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CreateWorkspaceMemberDto, UpdateWorkspaceMemberDto, WorkspaceMemberInvestmentQueryDto } from './dto';
import { WorkspaceMembersService } from './workspace-members.service';

@UseGuards(JwtAuthGuard)
@Controller('workspace-members')
export class WorkspaceMembersController {
  constructor(private readonly service: WorkspaceMembersService) {}

  @Get()
  list(@CurrentUser() user: JwtUser) {
    return this.service.list(user.sub);
  }

  @Get('select')
  select(@CurrentUser() user: JwtUser) {
    return this.service.selectOptions(user.sub);
  }

  @Get('investments/summary')
  investmentsSummary(@CurrentUser() user: JwtUser) {
    return this.service.investmentsSummary(user.sub);
  }

  @Get(':memberId/investments')
  memberInvestments(
    @CurrentUser() user: JwtUser,
    @Param('memberId') memberId: string,
    @Query() query: WorkspaceMemberInvestmentQueryDto,
  ) {
    return this.service.memberInvestments(user.sub, memberId, query.displayCurrency);
  }

  @Post()
  create(@CurrentUser() user: JwtUser, @Body() dto: CreateWorkspaceMemberDto) {
    return this.service.create(user.sub, dto);
  }

  @Patch(':memberId')
  update(
    @CurrentUser() user: JwtUser,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateWorkspaceMemberDto,
  ) {
    return this.service.update(user.sub, memberId, dto);
  }

  @Delete(':memberId')
  remove(@CurrentUser() user: JwtUser, @Param('memberId') memberId: string) {
    return this.service.remove(user.sub, memberId);
  }
}
