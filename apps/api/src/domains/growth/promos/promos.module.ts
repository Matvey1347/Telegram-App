import { Module } from '@nestjs/common';
import { PromosController } from './promos.controller';
import { PromoBatchService } from './promo-batch.service';
import { PromosService } from './promos.service';

@Module({
  controllers: [PromosController],
  providers: [PromosService, PromoBatchService],
  exports: [PromoBatchService],
})
export class PromosModule {}
