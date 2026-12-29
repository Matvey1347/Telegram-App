import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  CreateTelegramChannelAdAnalysisDto,
  UpdateTelegramChannelAdAnalysisDto,
} from './dto';
import { TelegramChannelsService } from './telegram-channels.service';

/** Ad analyses of external channels: advertising records, owned by their assigned member. */
@UseGuards(JwtAuthGuard)
@Controller('telegram-channels')
export class TelegramChannelAdAnalysesController {
  constructor(
    private readonly service: TelegramChannelsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get(':id/ad-analyses')
  adAnalyses(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.adAnalyses(user.sub, id);
  }

  @Post(':id/ad-analyses')
  async createAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateTelegramChannelAdAnalysisDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    return this.service.createAdAnalysis(user.sub, id, dto);
  }

  @Patch(':id/ad-analyses/:analysisId')
  // Own-or-any is checked in the service, which loads the record.
  updateAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('analysisId') analysisId: string,
    @Body() dto: UpdateTelegramChannelAdAnalysisDto,
  ) {
    return this.service.updateAdAnalysis(user.sub, id, analysisId, dto);
  }

  @Delete(':id/ad-analyses/:analysisId')
  // Own-or-any is checked in the service, which loads the record.
  deleteAdAnalysis(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('analysisId') analysisId: string,
  ) {
    return this.service.deleteAdAnalysis(user.sub, id, analysisId);
  }
}
