import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  TelegramContentHypothesisInputDto,
  TelegramManagedPostHypothesesInputDto,
} from './telegram-content-hypotheses.dto';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId')
export class TelegramContentHypothesesController {
  constructor(
    private readonly service: TelegramContentHypothesesService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}
  @Get('content-hypotheses') list(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
  ) {
    return this.service.list(user.sub, channelId);
  }
  @Get('content-hypotheses/post-options') postOptions(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
  ) {
    return this.service.postOptions(user.sub, channelId);
  }
  @Post('content-hypotheses') async create(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: TelegramContentHypothesisInputDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.service.create(user.sub, channelId, dto);
  }
  @Patch('content-hypotheses/:hypothesisId') async update(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('hypothesisId') hypothesisId: string,
    @Body() dto: TelegramContentHypothesisInputDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.update(user.sub, channelId, hypothesisId, dto);
  }
  @Delete('content-hypotheses/:hypothesisId') async remove(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('hypothesisId') hypothesisId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.deleteAny');
    return this.service.remove(user.sub, channelId, hypothesisId);
  }
  @Put('managed-posts/:postId/hypotheses') async setPost(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() dto: TelegramManagedPostHypothesesInputDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.setPostHypotheses(user.sub, channelId, postId, dto);
  }
}
