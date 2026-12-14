import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'telegram-system-api',
      version: process.env.RAILWAY_GIT_COMMIT_SHA ?? null,
      timestamp: new Date().toISOString(),
    };
  }
}
