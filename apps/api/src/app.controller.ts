import { Controller, Get } from '@nestjs/common';
import { RollingDeploymentHandoff } from './common/rolling-deployment-handoff';

@Controller()
export class AppController {
  constructor(private readonly handoff?: RollingDeploymentHandoff) {}

  @Get('health')
  health() {
    this.handoff?.ready();
    return {
      status: 'ok',
      service: 'telegram-system-api',
      timestamp: new Date().toISOString(),
    };
  }
}
