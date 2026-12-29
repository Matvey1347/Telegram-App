import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { TelegramBotsModule } from '../../telegram/telegram-bots/telegram-bots.module';
import { TrashController } from './trash.controller';
import { TrashService } from './trash.service';
@Module({
  imports: [PrismaModule, TelegramBotsModule],
  controllers: [TrashController],
  providers: [TrashService],
})
export class TrashModule {}
