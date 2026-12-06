import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsDefined,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  ValidateIf,
} from 'class-validator';
import type {
  TelegramDraftImportAdmission,
  TelegramUnifiedImportManifest,
} from '@telegram-system/shared';

class GroupRowDto {
  @IsString() @MaxLength(100) ref!: string;
  @IsIn(['CREATE', 'UPDATE', 'DELETE']) action!: 'CREATE' | 'UPDATE' | 'DELETE';
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(200) icon?: string | null;
  @IsOptional() @IsBoolean() imported?: boolean;
}
class HypothesisValueDto {
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string | null;
  @IsOptional()
  @IsIn(['ACTIVE', 'SUCCESSFUL', 'FAILED', 'ARCHIVED'])
  status?: 'ACTIVE' | 'SUCCESSFUL' | 'FAILED' | 'ARCHIVED';
  @IsOptional() @IsString() @MaxLength(4000) conclusion?: string | null;
}
class HypothesisRowDto {
  @IsString() @MaxLength(100) ref!: string;
  @IsIn(['CREATE', 'UPDATE', 'ARCHIVE', 'DELETE']) action!:
    | 'CREATE'
    | 'UPDATE'
    | 'ARCHIVE'
    | 'DELETE';
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() @MaxLength(200) icon?: string | null;
  @IsOptional() @IsBoolean() imported?: boolean;
  @IsOptional()
  @ValidateNested()
  @Type(() => HypothesisValueDto)
  value?: HypothesisValueDto;
}
class EditorialDto {
  @IsString() @MaxLength(120) sphere!: string;
  @IsString() @MaxLength(120) rubric!: string;
  @IsOptional() @IsString() @MaxLength(2000) sphereDescription?: string;
  @IsOptional() @IsString() @MaxLength(2000) rubricDescription?: string;
}

class PostRowDto {
  @IsString() @MaxLength(100) ref!: string;
  @IsIn(['CREATE', 'UPDATE', 'DELETE']) action!: 'CREATE' | 'UPDATE' | 'DELETE';
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() @MaxLength(200) icon?: string | null;
  @IsOptional() @IsString() @MaxLength(20000) text?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  imageUrls?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  imageSearch?: string[];
  @IsOptional() @IsObject() @ValidateNested() @Type(() => EditorialDto)
  editorial?: EditorialDto;
  @IsOptional() @IsString() groupRef?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  hypothesisRefs?: string[];
  @IsOptional() @IsBoolean() imported?: boolean;
  @IsOptional() @IsBoolean() approved?: boolean;
}
class ScheduleRowDto {
  @IsOptional() @IsIn(['SCHEDULE', 'UNSCHEDULE']) action?:
    | 'SCHEDULE'
    | 'UNSCHEDULE';
  @ValidateIf(
    (row: ScheduleRowDto) => row.action !== 'UNSCHEDULE' && !row.postId?.trim(),
  )
  @IsString()
  postRef?: string;
  @ValidateIf(
    (row: ScheduleRowDto) =>
      row.action === 'UNSCHEDULE' || !row.postRef?.trim(),
  )
  @IsString()
  postId?: string;
  @IsOptional()
  @IsIn(['SLOT', 'CUSTOM'])
  placementMode?: 'SLOT' | 'CUSTOM';
  @IsOptional()
  @IsString()
  slotId?: string;
  @ValidateIf((row: ScheduleRowDto) => row.action !== 'UNSCHEDULE')
  @IsString()
  scheduledAt?: string;
  @IsOptional() @IsIn(['CONTENT', 'AD']) slotKind?: 'CONTENT' | 'AD';
  @IsOptional() @IsBoolean() imported?: boolean;
}
class DeleteTargetDto {
  @IsString() id!: string;
  @IsOptional() @IsBoolean() imported?: boolean;
}
class DeleteSectionDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DeleteTargetDto)
  groups?: DeleteTargetDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DeleteTargetDto)
  hypotheses?: DeleteTargetDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => DeleteTargetDto)
  posts?: DeleteTargetDto[];
}

export class TelegramUnifiedImportDto implements TelegramUnifiedImportManifest {
  @IsInt() @Min(1) version!: 1;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => GroupRowDto)
  groups?: GroupRowDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => HypothesisRowDto)
  hypotheses?: HypothesisRowDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PostRowDto)
  posts?: PostRowDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScheduleRowDto)
  schedule?: ScheduleRowDto[];
  @IsOptional()
  @ValidateNested()
  @Type(() => DeleteSectionDto)
  delete?: DeleteSectionDto;
}

export class TelegramDraftImportAdmissionDto implements TelegramDraftImportAdmission {
  @IsString()
  @MinLength(8)
  @MaxLength(160)
  @Matches(/^\S+$/)
  clientCommandId!: string;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  manifestHash!: string;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => TelegramUnifiedImportDto)
  manifest!: TelegramUnifiedImportDto;
}
