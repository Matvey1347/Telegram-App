import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramManualSyncAdmissionDto } from './telegram-manual-sync.dto';
import { TelegramManualSyncOperationsService } from './telegram-manual-sync-operations.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-sync/manual-operations')
export class TelegramManualSyncOperationsController {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly operations: TelegramManualSyncOperationsService,
  ) {}

  private async scope(user: JwtUser) {
    return {
      actorUserId: user.sub,
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(user.sub),
    };
  }

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async admit(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramManualSyncAdmissionDto,
  ) {
    return this.operations.admit(await this.scope(user), dto);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@CurrentUser() user: JwtUser) {
    return this.operations.list(await this.scope(user));
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async detail(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.operations.detail(await this.scope(user), id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async cancel(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.operations.cancel(await this.scope(user), id);
  }
}
