import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramPublicationSummaryService } from './telegram-publication-summary.service';

@UseGuards(JwtAuthGuard)
@Controller('publication-summary')
export class TelegramPublicationSummaryController {
  constructor(private readonly summary: TelegramPublicationSummaryService) {}

  @Get()
  read(@CurrentUser() user: JwtUser) {
    return this.summary.read(user.sub);
  }
}
