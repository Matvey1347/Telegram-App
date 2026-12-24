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
import { IsOptional, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { TelegramChannelDisplayQueryDto } from '../telegram-channels/dto';
import { TelegramChannelPerformanceHistoryQueryDto } from '../telegram-channels/telegram-channel-bounded-read.dto';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CreateTelegramChannelNetworkDto } from './dto/create-telegram-channel-network.dto';
import { UpdateTelegramChannelNetworkDto } from './dto/update-telegram-channel-network.dto';
import { TelegramChannelNetworksService } from './telegram-channel-networks.service';
import { TelegramChannelNetworkOptionsService } from './telegram-channel-network-options.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';

class TelegramChannelNetworkListQueryDto extends PaginationQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channel-networks')
export class TelegramChannelNetworksController {
  constructor(
    private service: TelegramChannelNetworksService,
    private networkOptions: TelegramChannelNetworkOptionsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get('options')
  networkOptionsList(@CurrentUser() user: JwtUser) {
    return this.networkOptions.list(user.sub);
  }

  @Get()
  list(@CurrentUser() user: JwtUser, @Query() query: TelegramChannelNetworkListQueryDto) {
    return this.service.list(user.sub, query);
  }

  @Get(':id/summary')
  summary(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.getNetworkSummary(user.sub, id);
  }

  @Get(':id/traffic-attribution')
  trafficAttribution(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.trafficAttribution(user.sub, id);
  }

  @Get(':id/performance-history')
  performanceHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: TelegramChannelPerformanceHistoryQueryDto,
  ) {
    return this.service.performanceHistory(user.sub, id, query.range);
  }

  @Get(':id')
  getById(@CurrentUser() user: JwtUser, @Param('id') id: string, @Query() query: TelegramChannelDisplayQueryDto) {
    return this.service.getById(user.sub, id, query.displayCurrency);
  }

  @Post()
  async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateTelegramChannelNetworkDto,
  ) {
    await this.authorization.require(user.sub, 'channels.create');
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateTelegramChannelNetworkDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'channels.deleteAny');
    return this.service.remove(user.sub, id);
  }
}
