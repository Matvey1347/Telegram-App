import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { AccountService } from './account.service';
import {
  UpdateAppearanceDto,
  UpdateLocaleDto,
  UpdateMeDto,
  UpdatePasswordDto,
  UpdateWorkspaceDto,
} from './dto';

@UseGuards(JwtAuthGuard)
@Controller('account')
export class AccountController {
  constructor(private readonly service: AccountService) {}

  @Get('me')
  me(@CurrentUser() user: JwtUser) {
    return this.service.me(user.sub);
  }

  @Get('shell')
  shell(@CurrentUser() user: JwtUser) {
    return this.service.shell(user.sub);
  }

  @Patch('me')
  updateMe(@CurrentUser() user: JwtUser, @Body() dto: UpdateMeDto) {
    return this.service.updateMe(user.sub, dto);
  }

  @Patch('locale')
  updateLocale(@CurrentUser() user: JwtUser, @Body() dto: UpdateLocaleDto) {
    return this.service.updateLocale(user.sub, dto.locale);
  }

  @Patch('appearance')
  updateAppearance(
    @CurrentUser() user: JwtUser,
    @Body() dto: UpdateAppearanceDto,
  ) {
    return this.service.updateAppearance(user.sub, dto.appearance);
  }

  @Patch('password')
  updatePassword(@CurrentUser() user: JwtUser, @Body() dto: UpdatePasswordDto) {
    return this.service.updatePassword(user.sub, dto);
  }

  @Patch('workspace')
  updateWorkspace(
    @CurrentUser() user: JwtUser,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.service.updateWorkspace(user.sub, dto);
  }
}
