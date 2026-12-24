import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { AdPlacementCheckPayload } from '@telegram-system/shared';

export class CheckAdPlacementsDto implements AdPlacementCheckPayload {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  channels?: string[];
}
