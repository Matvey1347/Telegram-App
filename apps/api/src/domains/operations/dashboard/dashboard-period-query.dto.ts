import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

export class DashboardPeriodQueryDto {
  @IsOptional() @IsIn(['false', 'true']) includeSales?: string;
  @IsOptional() @IsString() dateFrom?: string;
  @IsOptional() @IsString() dateTo?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}
