import {
  Body,
  Controller,
  Get,
  GoneException,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramCrmFollowUpMailingAdmissionService } from './telegram-crm-follow-up-mailing-admission.service';

class FollowUpMailingDto {
  /** The workspace on the person's screen: its clients are written to. */
  @IsString()
  @IsNotEmpty()
  workspaceId!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  text!: string;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-crm')
export class TelegramCrmFollowUpMailingController {
  constructor(
    private readonly admission: TelegramCrmFollowUpMailingAdmissionService,
  ) {}

  /** Retired: a page opened before `jobs` sent the messages itself. */
  @Get('follow-up/unanswered')
  retiredList(): never {
    throw new GoneException({
      code: 'CRM_FOLLOW_UP_RETIRED',
      message: 'This page is out of date. Refresh the page and try again.',
      replacement: 'follow-up/unanswered/jobs',
    });
  }

  @Post('follow-up/unanswered/jobs')
  @HttpCode(202)
  admit(
    @CurrentUser() user: JwtUser,
    @Body() { workspaceId, text }: FollowUpMailingDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.admission.admit(user.sub, workspaceId, text, key);
  }
}
