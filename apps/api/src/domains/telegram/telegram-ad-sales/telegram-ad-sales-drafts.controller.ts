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
import { SaveTelegramAdSaleDraftDto } from './dto';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-ad-sales/drafts')
export class TelegramAdSalesDraftsController {
  constructor(
    private readonly drafts: TelegramAdSalesDraftsService,
    private readonly access: TelegramAdSalesHttpAuthorizationService,
  ) {}

  @Get()
  async list(@CurrentUser() user: JwtUser) {
    await this.access.requireCreate(user.sub);
    return this.drafts.list(user.sub);
  }

  @Post()
  async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: SaveTelegramAdSaleDraftDto,
  ) {
    await this.access.requireCreate(user.sub);
    return this.drafts.create(user.sub, dto);
  }

  @Patch(':draftId')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('draftId') draftId: string,
    @Body() dto: SaveTelegramAdSaleDraftDto,
  ) {
    await this.access.requireCreate(user.sub);
    return this.drafts.update(user.sub, draftId, dto);
  }

  @Delete(':draftId')
  async delete(
    @CurrentUser() user: JwtUser,
    @Param('draftId') draftId: string,
  ) {
    await this.access.requireCreate(user.sub);
    return this.drafts.delete(user.sub, draftId);
  }
}
