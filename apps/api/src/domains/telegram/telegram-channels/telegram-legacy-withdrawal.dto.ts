import { IsDateString, IsString, Matches } from 'class-validator';

export const LEGACY_NATIVE_CLAIM =
  /^native-cancel:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export class TelegramLegacyWithdrawalDto {
  @IsString()
  @Matches(LEGACY_NATIVE_CLAIM)
  expectedClaim!: string;

  @IsString()
  @Matches(/^\d{1,20}$/)
  expectedTelegramUserId!: string;

  @IsDateString()
  expectedRevision!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  approvedFingerprint!: string;
}
