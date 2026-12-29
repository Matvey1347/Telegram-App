import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CrmInboxConversationsQueryDto, SetCrmConversationArchiveDto, SetCrmConversationTagsDto, SetCrmUnreadIgnoredDto } from './telegram-crm-inbox-conversations.dto';
import { TelegramCrmInboxCommandService } from './telegram-crm-inbox-command.service';
import { TelegramCrmTagCommandService } from './telegram-crm-tag-command.service';
import { TelegramCrmInboxFoldersService } from './telegram-crm-inbox-folders.service';
import { TelegramCrmInboxConversationsService } from './telegram-crm-inbox-conversations.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm/inbox')
export class TelegramCrmInboxConversationsController {
  constructor(
    private readonly conversations: TelegramCrmInboxConversationsService,
    private readonly folders: TelegramCrmInboxFoldersService,
    private readonly commands: TelegramCrmInboxCommandService,
    private readonly tags: TelegramCrmTagCommandService,
  ) {}

  @Get('folders')
  listFolders(@CurrentUser() user: JwtUser) {
    return this.folders.list(user.sub);
  }

  @Post('conversations/:id/unread-ignore')
  setUnreadIgnored(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: SetCrmUnreadIgnoredDto) {
    return this.conversations.setIgnoreInUnread(user.sub, id, dto.ignored);
  }

  @Post('conversations/:id/archive')
  setArchive(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: SetCrmConversationArchiveDto) {
    return this.commands.setArchived(user.sub, id, dto.archived);
  }

  @Post('conversations/:id/tags')
  setTags(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: SetCrmConversationTagsDto) {
    return this.tags.setConversationTags(user.sub, id, dto);
  }

  @Post('conversations/:id/tags/add')
  addTags(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: SetCrmConversationTagsDto) {
    return this.tags.addConversationTags(user.sub, id, dto);
  }

  @Get('facets')
  facets(@CurrentUser() user: JwtUser) {
    return this.conversations.facets(user.sub);
  }

  @Get('conversations')
  list(
    @CurrentUser() user: JwtUser,
    @Query() query: CrmInboxConversationsQueryDto,
  ) {
    return this.conversations.list(user.sub, query);
  }
}
