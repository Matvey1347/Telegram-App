import { Controller, Get } from '@nestjs/common';
import { deployedCommit } from './config/deployment-version';

@Controller()
export class AppController {
  @Get('health')
  health() {
    return {
      status: 'ok',
      service: 'telegram-system-api',
      version: deployedCommit(),
      timestamp: new Date().toISOString(),
    };
  }
}
