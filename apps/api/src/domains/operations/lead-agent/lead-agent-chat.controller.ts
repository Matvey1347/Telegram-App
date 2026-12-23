import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { LeadAgentChatService } from './lead-agent-chat.service';

class LeadMessageDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  text!: string;
}

/** Answers hold money and clients, so the chat belongs to the workspace owner. */
@UseGuards(JwtAuthGuard)
@Controller('operations/agents/lead/messages')
export class LeadAgentChatController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly chat: LeadAgentChatService,
  ) {}

  private async owner(userId: string) {
    const access = await this.authorization.require(
      userId,
      'operations.manageAi',
    );
    if (!access.isOwner) throw new ForbiddenException();
    return access.workspaceId;
  }

  @Get() async list(@CurrentUser() user: JwtUser) {
    return this.chat.messages(await this.owner(user.sub));
  }

  @Post() @HttpCode(200) async send(
    @CurrentUser() user: JwtUser,
    @Body() { text }: LeadMessageDto,
  ) {
    return this.chat.send(await this.owner(user.sub), user.sub, text);
  }
}
