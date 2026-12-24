import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/pagination/pagination-query.dto';

export class AdHypothesisQueryDto extends PaginationQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  telegramChannelIds?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class AdHypothesisDisplayQueryDto {
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}
