import { Body, Controller, Delete, Get, Patch, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional } from 'class-validator';
import type { AiSubscriptionSettings } from '@telegram-system/shared';
import { CurrentUser, type JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { AiProviderConnectionService } from './ai-provider-connection.service';
import { ChatgptLoginService } from './chatgpt-login.service';

export class AiSubscriptionSettingsDto implements AiSubscriptionSettings {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() useForText?: boolean;
  @IsOptional() @IsBoolean() useForImages?: boolean;
  @IsOptional() @IsBoolean() fallbackToApi?: boolean;
}

@UseGuards(JwtAuthGuard)
@Controller('operations/ai/subscription')
export class ChatgptSubscriptionController {
  constructor(
    private readonly connections: AiProviderConnectionService,
    private readonly login: ChatgptLoginService,
  ) {}

  @Patch() update(@CurrentUser() user: JwtUser, @Body() input: AiSubscriptionSettingsDto) {
    return this.connections.updateSubscription(user.sub, input);
  }
  @Delete() remove(@CurrentUser() user: JwtUser) {
    return this.connections.remove(user.sub, 'CHATGPT');
  }
  @Get('login') loginStatus(@CurrentUser() user: JwtUser) {
    return this.login.status(user.sub);
  }
  @Post('login') startLogin(@CurrentUser() user: JwtUser) {
    return this.login.start(user.sub);
  }
  @Delete('login') cancelLogin(@CurrentUser() user: JwtUser) {
    return this.login.cancel(user.sub);
  }
}
