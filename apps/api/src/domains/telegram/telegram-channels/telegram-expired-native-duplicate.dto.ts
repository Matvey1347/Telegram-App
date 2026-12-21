import { IsDateString, Matches } from 'class-validator';

export class TelegramExpiredNativeDuplicateDto {
  @Matches(/^[1-9]\d{0,9}$/)
  publishedId!: string;

  @IsDateString()
  expectedRevision!: string;

  @Matches(/^[a-f0-9]{64}$/)
  approvedFingerprint!: string;
}
