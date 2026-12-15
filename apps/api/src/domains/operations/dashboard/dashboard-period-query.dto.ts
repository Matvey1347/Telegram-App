import { IsOptional, IsString, Matches } from 'class-validator';

export class DashboardPeriodQueryDto {
  @IsOptional() @IsString() dateFrom?: string;
  @IsOptional() @IsString() dateTo?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) displayCurrency?: string;
}
