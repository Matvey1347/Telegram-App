import { IsIn, IsUUID, ValidateIf } from 'class-validator';
import type {
  LeadHistoryCommandInput,
  LeadHistoryCommandKind,
} from '@telegram-system/shared';

export class LeadHistoryCommandDto implements LeadHistoryCommandInput {
  @IsUUID('4')
  clientCommandId!: string;

  @IsIn(['START', 'PAUSE', 'RESUME'])
  kind!: LeadHistoryCommandKind;

  @ValidateIf((_object, value) => value !== null)
  @IsUUID('4')
  expectedGenerationId!: string | null;
}
