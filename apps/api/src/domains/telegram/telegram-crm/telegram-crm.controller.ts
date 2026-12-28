import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramAdvertiserPhotoService } from './telegram-advertiser-photo.service';
import { TelegramCrmContactCommandService } from './telegram-crm-contact-command.service';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';
import { TelegramCrmContactReadService } from './telegram-crm-contact-read.service';
import { TelegramCrmAnalyticsService } from './telegram-crm-analytics.service';
import { TelegramCrmConversationService } from './telegram-crm-conversation.service';
import {
  CreateCrmContactDto,
  AttachCrmConversationDto,
  CreateCrmTagDto,
  CreateCrmConversationDto,
  CrmAnalyticsQueryDto,
  CrmContactsQueryDto,
  CrmConversationsQueryDto,
  CrmMessagesQueryDto,
  SetCrmReplyAlertMuteDto,
  SetCrmContactTagsDto,
  UpdateCrmContactDto,
  UpdateCrmWorkspaceSettingsDto,
  UpsertCrmPeerDto,
} from './telegram-crm.dto';
import { TelegramCrmMessageReadService } from './telegram-crm-message-read.service';
import { TelegramCrmPeerService } from './telegram-crm-peer.service';
import { TelegramCrmSettingsService } from './telegram-crm-settings.service';
import { TelegramCrmConversationAttachService } from './telegram-crm-conversation-attach.service';
import { TelegramCrmContactExportService } from './telegram-crm-contact-export.service';
import { TelegramCrmWorkspaceExportService } from './telegram-crm-workspace-export.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm')
export class TelegramCrmController {
  constructor(
    private readonly contactRead: TelegramCrmContactReadService,
    private readonly contactAnalytics: TelegramCrmAnalyticsService,
    private readonly contactCommands: TelegramCrmContactCommandService,
    private readonly tagCommands: TelegramCrmTagCommandService,
    private readonly peers: TelegramCrmPeerService,
    private readonly conversations: TelegramCrmConversationService,
    private readonly messages: TelegramCrmMessageReadService,
    private readonly settings: TelegramCrmSettingsService,
    private readonly conversationAttach: TelegramCrmConversationAttachService,
    private readonly contactExport: TelegramCrmContactExportService,
    private readonly workspaceExport: TelegramCrmWorkspaceExportService,
    private readonly photos?: TelegramAdvertiserPhotoService,
  ) {}

  @Get('contacts')
  async listContacts(
    @CurrentUser() user: JwtUser,
    @Query() query: CrmContactsQueryDto,
  ) {
    const page = await this.contactRead.list(user.sub, query);
    this.photos?.request(page.items[0]?.workspaceId, page.items);
    return page;
  }

  @Get('tags')
  listTags(@CurrentUser() user: JwtUser) {
    return this.contactRead.listTags(user.sub);
  }

  // Keep this outside `contacts/:id`: some running Nest/Express route tables
  // resolve the dynamic contact path before a later-added static child path.
  @Get('contact-export')
  exportContacts(
    @CurrentUser() user: JwtUser,
    @Query() query: CrmContactsQueryDto,
  ) {
    return this.contactExport.export(user.sub, query.segment);
  }

  @Get('workspace-export')
  async exportWorkspace(
    @CurrentUser() user: JwtUser,
    @Res() response: Response,
  ) {
    const records = await this.workspaceExport.open(user.sub);
    if (response.destroyed) return;
    response
      .type('text/plain; charset=utf-8')
      .set('Cache-Control', 'private, no-store');
    await pipeline(records, response);
  }

  @Get('analytics')
  analytics(@CurrentUser() user: JwtUser, @Query() query: CrmAnalyticsQueryDto) {
    return this.contactAnalytics.analytics(user.sub, query.displayCurrency);
  }

  @Post('tags')
  createTag(@CurrentUser() user: JwtUser, @Body() dto: CreateCrmTagDto) {
    return this.tagCommands.createTag(user.sub, dto);
  }

  @Patch('tags/:id')
  updateTag(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: CreateCrmTagDto) {
    return this.tagCommands.updateTag(user.sub, id, dto);
  }

  @Delete('tags/:id')
  @HttpCode(204)
  deleteTag(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.tagCommands.deleteTag(user.sub, id);
  }

  @Get('contacts/:id')
  getContact(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.contactRead.get(user.sub, id);
  }

  @Get('contacts/:id/chat-context')
  getChatContext(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.contactRead.getChatContext(user.sub, id);
  }

  @Get('unread')
  unread(@CurrentUser() user: JwtUser) {
    return this.contactRead.unread(user.sub);
  }

  @Post('contacts')
  createContact(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateCrmContactDto,
  ) {
    return this.contactCommands.create(user.sub, dto);
  }

  @Patch('contacts/:id')
  updateContact(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateCrmContactDto,
  ) {
    return this.contactCommands.update(user.sub, id, dto);
  }

  @Patch('contacts/:id/reply-alert')
  setReplyAlertMuted(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SetCrmReplyAlertMuteDto,
  ) {
    return this.contactCommands.setReplyAlertMuted(user.sub, id, dto);
  }

  @Patch('contacts/:id/tags')
  setContactTags(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SetCrmContactTagsDto,
  ) {
    return this.tagCommands.setTags(user.sub, id, dto);
  }

  @Post('contacts/:id/archive')
  archiveContact(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.contactCommands.archive(user.sub, id);
  }

  @Post('contacts/:id/restore')
  restoreContact(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.contactCommands.restore(user.sub, id);
  }

  @Post('peers')
  upsertPeer(@CurrentUser() user: JwtUser, @Body() dto: UpsertCrmPeerDto) {
    return this.peers.upsert(user.sub, dto);
  }

  @Post('conversations')
  createConversation(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateCrmConversationDto,
  ) {
    return this.conversations.create(user.sub, dto);
  }

  @Post('contacts/:id/conversations/attach')
  attachConversation(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: AttachCrmConversationDto,
  ) {
    return this.conversationAttach.attach(user.sub, id, dto);
  }

  @Post('contacts/:id/sync-telegram')
  syncTelegramContact(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: Pick<AttachCrmConversationDto, 'reference'>,
  ) {
    return this.conversationAttach.attachFromAnyConnectedAccount(
      user.sub,
      id,
      dto.reference,
    );
  }

  @Get('conversations')
  listConversations(
    @CurrentUser() user: JwtUser,
    @Query() query: CrmConversationsQueryDto,
  ) {
    return this.conversations.list(user.sub, query);
  }

  @Get('conversations/:id')
  getConversation(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.conversations.get(user.sub, id);
  }

  @Get('conversations/:id/messages')
  listMessages(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: CrmMessagesQueryDto,
  ) {
    return this.messages.list(user.sub, id, query);
  }

  @Get('settings')
  getSettings(@CurrentUser() user: JwtUser) {
    return this.settings.get(user.sub);
  }

  @Patch('settings')
  updateSettings(
    @CurrentUser() user: JwtUser,
    @Body() dto: UpdateCrmWorkspaceSettingsDto,
  ) {
    return this.settings.update(user.sub, dto);
  }
}
