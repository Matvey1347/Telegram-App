import { IsNumber, Matches, Max, Min } from 'class-validator';

export class DashboardRequestPriceDto {
  @IsNumber()
  @Min(0)
  @Max(999_999_999)
  amount!: number;

  @Matches(/^[A-Z]{3}$/)
  currency!: string;
}
