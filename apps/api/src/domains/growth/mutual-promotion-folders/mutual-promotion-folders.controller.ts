import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import {
  CrossPromotionPermissionGuard,
  VpFolderPermission,
} from '../cross-promotion-plans/cross-promotion-permission.guard';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import {
  CreateMutualPromotionFolderDto,
  CreateMutualPromotionPostDto,
  ImportMutualPromotionInviteLinkDto,
  MutualPromotionExpenseDto,
  MutualPromotionFolderQueryDto,
  MutualPromotionDisplayQueryDto,
  MutualPromotionInviteOptionsQueryDto,
  UpdateMutualPromotionFolderDto,
  UpdateMutualPromotionFolderTitleDto,
  UpdateMutualPromotionInviteLinksDto,
  UpdateMutualPromotionPostDto,
} from './dto';
import { MutualPromotionCommandService } from './mutual-promotion-command.service';
import { MutualPromotionExpenseService } from './mutual-promotion-expense.service';
import { MutualPromotionInviteLinkEditService } from './mutual-promotion-invite-link-edit.service';
import { MutualPromotionInviteLinkImportService } from './mutual-promotion-invite-link-import.service';
import { MutualPromotionReadService } from './mutual-promotion-read.service';

@UseGuards(JwtAuthGuard, CrossPromotionPermissionGuard)
@Controller('mutual-promotion-folders')
export class MutualPromotionFoldersController {
  constructor(
    private readonly commands: MutualPromotionCommandService,
    private readonly expenses: MutualPromotionExpenseService,
    private readonly inviteLinkEdits: MutualPromotionInviteLinkEditService,
    private readonly inviteLinkImports: MutualPromotionInviteLinkImportService,
    private readonly reads: MutualPromotionReadService,
    private readonly streamResponse: StreamResponseService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: JwtUser,
    @Query() query: MutualPromotionFolderQueryDto,
  ) {
    return this.reads.list(user.sub, query);
  }

  @Get('invite-link-options')
  inviteLinkOptions(
    @CurrentUser() user: JwtUser,
    @Query() query: MutualPromotionInviteOptionsQueryDto,
  ) {
    return this.reads.inviteLinkOptions(user.sub, query);
  }

  @Post('invite-link-options/import')
  @VpFolderPermission('advertising.create')
  importInviteLink(
    @CurrentUser() user: JwtUser,
    @Body() dto: ImportMutualPromotionInviteLinkDto,
  ) {
    return this.inviteLinkImports.import(user.sub, dto);
  }

  @Post()
  @VpFolderPermission('advertising.create')
  create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateMutualPromotionFolderDto,
  ) {
    return this.commands.create(user.sub, dto);
  }

  @Get(':id')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: MutualPromotionDisplayQueryDto,
  ) {
    return this.reads.detail(user.sub, id, query.displayCurrency);
  }

  @Patch(':id')
  @VpFolderPermission('advertising.editAny')
  update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateMutualPromotionFolderDto,
  ) {
    return this.commands.update(user.sub, id, dto);
  }

  @Patch(':id/title')
  @VpFolderPermission('advertising.editAny')
  updateTitle(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateMutualPromotionFolderTitleDto,
  ) {
    return this.commands.updateTitle(user.sub, id, dto);
  }

  @Post(':id/refresh-invite-links')
  @VpFolderPermission('advertising.editAny')
  refreshInviteLinkData(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.commands.refreshInviteLinkData(user.sub, id);
  }

  @Delete(':id')
  @VpFolderPermission('advertising.deleteAny')
  remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.commands.remove(user.sub, id);
  }

  @Patch(':id/invite-links')
  @VpFolderPermission('advertising.editAny')
  updateInviteLinks(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateMutualPromotionInviteLinksDto,
  ) {
    return this.inviteLinkEdits.update(user.sub, id, dto);
  }

  @Post(':id/posts')
  @VpFolderPermission('advertising.editAny')
  addPost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CreateMutualPromotionPostDto,
  ) {
    return this.commands.addPost(user.sub, id, dto);
  }

  @Patch(':id/posts/:postId')
  @VpFolderPermission('advertising.editAny')
  updatePost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
    @Body() dto: UpdateMutualPromotionPostDto,
  ) {
    return this.commands.updatePost(user.sub, id, postId, dto);
  }

  @Delete(':id/posts/:postId')
  @VpFolderPermission('advertising.editAny')
  removePost(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('postId') postId: string,
  ) {
    return this.commands.removePost(user.sub, id, postId);
  }

  @Post(':id/activate')
  @VpFolderPermission('advertising.schedule', 'advertising.editAny')
  activate(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() response: Response,
  ) {
    return this.streamResponse.stream(response, {
      eventPrefix: 'mutual_promotion.activation_stream',
      action: (onProgress) => this.commands.activate(user.sub, id, onProgress),
    });
  }

  @Post(':id/cancel')
  @VpFolderPermission('advertising.schedule', 'advertising.editAny')
  cancel(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.commands.cancel(user.sub, id);
  }

  @Put(':id/participants/:participantId/expense')
  @VpFolderPermission('advertising.editAny')
  upsertExpense(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
    @Body() dto: MutualPromotionExpenseDto,
  ) {
    return this.expenses.upsert(user.sub, id, participantId, dto);
  }
}
