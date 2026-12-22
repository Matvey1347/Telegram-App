import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, Matches } from 'class-validator';
import type { AiApiKeyKind } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { AiProviderConnectionService } from './ai-provider-connection.service';

const Kind = {
  OPENAI_API: 'OPENAI_API',
} as const satisfies Record<AiApiKeyKind, AiApiKeyKind>;

export class AiConnectionKeyDto {
  @Matches(/^\s*sk-[A-Za-z0-9_-]{16,400}\s*$/, {
    message: 'AI_KEY_FORMAT_INVALID',
  })
  apiKey!: string;
}
export class AiConnectionStateDto {
  @IsBoolean() enabled!: boolean;
}

@UseGuards(JwtAuthGuard)
@Controller('operations/ai/connections')
export class AiProviderConnectionController {
  constructor(private readonly connections: AiProviderConnectionService) {}

  @Get() list(@CurrentUser() user: JwtUser) {
    return this.connections.list(user.sub);
  }
  @Put(':kind/key') saveKey(
    @CurrentUser() user: JwtUser,
    @Param('kind', new ParseEnumPipe(Kind)) kind: AiApiKeyKind,
    @Body() input: AiConnectionKeyDto,
  ) {
    return this.connections.saveKey(user.sub, kind, input.apiKey);
  }
  @Patch(':kind') setEnabled(
    @CurrentUser() user: JwtUser,
    @Param('kind', new ParseEnumPipe(Kind)) kind: AiApiKeyKind,
    @Body() input: AiConnectionStateDto,
  ) {
    return this.connections.setEnabled(user.sub, kind, input.enabled);
  }
  @Delete(':kind') remove(
    @CurrentUser() user: JwtUser,
    @Param('kind', new ParseEnumPipe(Kind)) kind: AiApiKeyKind,
  ) {
    return this.connections.remove(user.sub, kind);
  }
}
