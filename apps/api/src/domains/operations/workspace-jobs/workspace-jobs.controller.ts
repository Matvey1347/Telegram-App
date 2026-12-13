import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceJobsService } from './workspace-jobs.service';

/**
 * Shared read and control routes for every job kind. Admission stays in the
 * owning section's controller; sections must not add their own job routes.
 */
@UseGuards(JwtAuthGuard)
@Controller('workspace-jobs')
export class WorkspaceJobsController {
  constructor(private readonly jobs: WorkspaceJobsService) {}

  @Get()
  listActive(@CurrentUser() user: JwtUser, @Query('scope') scope?: string) {
    return this.jobs.listActive(user.sub, scope);
  }

  @Get(':id')
  get(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.jobs.get(user.sub, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.jobs.cancel(user.sub, id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.jobs.retry(user.sub, id);
  }

  @Post(':id/acknowledge')
  @HttpCode(204)
  acknowledge(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.jobs.acknowledge(user.sub, id);
  }
}
