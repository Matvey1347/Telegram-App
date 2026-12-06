import {
  Controller,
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
import { TelegramAdSalesPlacementNativePublicationService } from './telegram-ad-sales-placement-native-publication.service';

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-ad-sales/:saleId/placements/:placementId/native-publication',
)
export class TelegramAdSalesNativePublicationController {
  constructor(
    private readonly publication: TelegramAdSalesPlacementNativePublicationService,
  ) {}

  @Post('check')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  check(
    @CurrentUser() user: JwtUser,
    @Param('saleId') saleId: string,
    @Param('placementId') placementId: string,
  ) {
    return this.publication.check(user.sub, saleId, placementId);
  }
}
