import { IsDateString, IsNotEmpty, IsString, Matches } from 'class-validator';

export class TelegramMissingNativeDuplicateDto {
  @IsString()
  @IsNotEmpty()
  publishedPostId!: string;

  @IsDateString()
  expectedRevision!: string;

  @Matches(/^[a-f0-9]{64}$/)
  approvedFingerprint!: string;
}
