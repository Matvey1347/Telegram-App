import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser } from '../../../../common/current-user.decorator';
import type { JwtUser } from '../../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../../common/jwt-auth.guard';
import {
  CreateTelegramBotDto,
  SwitchTelegramBotApplicationDto,
  UpdateTelegramBotDto,
  UpdateConfiguredSystemBotProfileDto,
  UpdateTelegramBotRuntimeProfileDto,
  UpsertTelegramBotRuntimeDto,
} from './dto';
import { TelegramBotsService } from './telegram-bots.service';
import { WorkspaceAuthorizationService } from '../../../workspace/workspace-authorization/workspace-authorization.service';
import { ConfiguredBotAnalyticsService } from './configured-bot-analytics.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-bots')
export class TelegramBotsController {
  constructor(
    private readonly service: TelegramBotsService,
    private readonly configuredBots: ConfiguredBotAnalyticsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get() findAll(@CurrentUser() user: JwtUser) {
    return this.service.findAll(user.sub);
  }

  // Keep static paths above :id so "configured" is never parsed as a bot ID.
  @Get('configured')
  configuredOverview(@CurrentUser() user: JwtUser) {
    return this.configuredBots.overview(user.sub);
  }

  @Get('configured/system/avatar')
  async configuredSystemAvatar(
    @CurrentUser() user: JwtUser,
    @Query('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Res() response: Response,
  ) {
    const avatar = await this.configuredBots.systemBotAvatar(
      user.sub,
      environment,
    );
    if (!avatar) return response.status(204).send();
    response.setHeader('Content-Type', avatar.contentType);
    // `version` in the overview URL changes only after the persisted bytes do.
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return response.send(avatar.bytes);
  }

  @Post('configured/system/avatars/refresh')
  async refreshConfiguredSystemAvatars(@CurrentUser() user: JwtUser) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    return this.configuredBots.refreshSystemBotAvatars(user.sub);
  }

  @Patch('configured/system/:environment/profile')
  async updateConfiguredSystemProfile(
    @CurrentUser() user: JwtUser,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Body() dto: UpdateConfiguredSystemBotProfileDto,
  ) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    return this.configuredBots.updateSystemBotProfile(user.sub, environment, {
      name: dto.name,
      description: dto.description,
    });
  }

  @Get('configured/finance/users')
  configuredFinanceUsers(
    @CurrentUser() user: JwtUser,
    @Query('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Query('cursor') cursor?: string,
  ) {
    return this.configuredBots.financeUsers(user.sub, environment, cursor);
  }

  @Get('configured/finance/avatar')
  async configuredFinanceAvatar(
    @CurrentUser() user: JwtUser,
    @Query('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Res() response: Response,
  ) {
    const avatar = await this.configuredBots.financeBotAvatar(
      user.sub,
      environment,
    );
    if (!avatar) return response.status(204).send();
    response.setHeader('Content-Type', avatar.contentType);
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return response.send(avatar.bytes);
  }

  @Post('configured/finance/avatars/refresh')
  async refreshConfiguredFinanceAvatars(@CurrentUser() user: JwtUser) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    return this.configuredBots.refreshFinanceBotAvatars(user.sub);
  }

  @Patch('configured/finance/:environment/profile')
  async updateConfiguredFinanceProfile(
    @CurrentUser() user: JwtUser,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Body() dto: UpdateConfiguredSystemBotProfileDto,
  ) {
    await this.authorization.require(user.sub, 'systemBots.manage');
    return this.configuredBots.updateFinanceBotProfile(user.sub, environment, {
      name: dto.name,
      description: dto.description,
    });
  }

  @Post() async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramBotDto,
  ) {
    await this.authorization.require(user.sub, 'bots.create');
    return this.service.create(user.sub, dto);
  }

  @Get(':id') findOne(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.findOne(user.sub, id);
  }

  @Patch(':id') async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramBotDto,
  ) {
    await this.authorization.require(user.sub, 'bots.editAny');
    return this.service.update(user.sub, id, dto);
  }

  @Post(':id/application') async switchApplication(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SwitchTelegramBotApplicationDto,
  ) {
    await this.authorization.require(user.sub, 'bots.manageCredentials');
    return this.service.switchApplication(user.sub, id, dto);
  }

  @Post(':id/runtimes/:environment')
  async upsertRuntime(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Body() dto: UpsertTelegramBotRuntimeDto,
  ) {
    await this.authorization.require(user.sub, 'bots.manageCredentials');
    return this.service.upsertRuntime(user.sub, id, environment, dto);
  }

  @Post(':id/runtimes/:environment/check')
  async checkRuntime(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
  ) {
    await this.authorization.require(user.sub, 'bots.manageRuntime');
    return this.service.checkRuntime(user.sub, id, environment);
  }

  @Patch(':id/runtimes/:environment/profile')
  @UseInterceptors(
    FileInterceptor('avatar', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  async updateRuntimeProfile(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
    @Body() dto: UpdateTelegramBotRuntimeProfileDto,
    @UploadedFile() avatar: Express.Multer.File | undefined,
  ) {
    await this.authorization.require(user.sub, 'bots.editAny');
    return this.service.updateRuntimeProfile(user.sub, id, environment, {
      name: dto.name,
      avatar,
    });
  }

  @Post(':id/runtimes/:environment/enable')
  async enableRuntime(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
  ) {
    await this.authorization.require(user.sub, 'bots.manageRuntime');
    return this.service.enableRuntime(user.sub, id, environment);
  }

  @Post(':id/runtimes/:environment/disable')
  async disableRuntime(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
  ) {
    await this.authorization.require(user.sub, 'bots.manageRuntime');
    return this.service.disableRuntime(user.sub, id, environment);
  }

  @Delete(':id/runtimes/:environment')
  async removeRuntime(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('environment') environment: 'LOCAL' | 'PRODUCTION',
  ) {
    await this.authorization.require(user.sub, 'bots.manageRuntime');
    return this.service.removeRuntime(user.sub, id, environment);
  }

  @Get(':id/channels') channels(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.channels(user.sub, id);
  }

  @Delete(':id') async remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    await this.authorization.require(user.sub, 'bots.deleteAny');
    return this.service.remove(user.sub, id);
  }
}
