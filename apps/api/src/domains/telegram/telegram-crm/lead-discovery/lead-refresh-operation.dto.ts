import { IsOptional, IsString, Matches, Length } from 'class-validator';
import type { LeadRefreshCommand } from '@telegram-system/shared';

export class LeadRefreshCommandDto implements LeadRefreshCommand {
  @Matches(/^\d{13}:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
  clientCommandId!: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  sourceId?: string | null;
}
