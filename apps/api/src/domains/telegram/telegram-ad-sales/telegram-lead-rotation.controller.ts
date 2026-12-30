import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramLeadRotationService } from './telegram-lead-rotation.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/lead-rotation')
export class TelegramLeadRotationController {
  constructor(private readonly rotation: TelegramLeadRotationService) {}

  @Get()
  list(@CurrentUser() user: JwtUser, @Query('q') query?: string) {
    return this.rotation.list(
      user.sub,
      typeof query === 'string' ? query.slice(0, 160) : undefined,
    );
  }
}
