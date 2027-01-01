import {
  Body,
  Controller,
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
import { requireAgentOwner } from '../agents/agent-owner';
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

@UseGuards(JwtAuthGuard)
@Controller('operations/agents/lead/messages')
export class LeadAgentChatController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly chat: LeadAgentChatService,
  ) {}

  private owner(userId: string) {
    return requireAgentOwner(this.authorization, userId);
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
