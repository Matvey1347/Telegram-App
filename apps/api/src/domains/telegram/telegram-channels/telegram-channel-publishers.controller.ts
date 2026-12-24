import { Body, Controller, Param, Put, UseGuards } from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { SetChannelPublishersDto } from './telegram-channel-publishers.dto';
import { TelegramChannelPublishersService } from './telegram-channel-publishers.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:id/publishers')
export class TelegramChannelPublishersController {
  constructor(
    private readonly publishers: TelegramChannelPublishersService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Put()
  async setOrder(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: SetChannelPublishersDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.publishers.setOrder(user.sub, id, dto.botSourceIds);
  }
}
