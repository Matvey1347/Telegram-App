export type TelegramInviteLinksResult = {
  scope: 'ALL_ADMINS' | 'PARTIAL_ADMINS';
  /** Authoritative channel-wide queue; null/absent means not verified. */
  pendingJoinRequestsCount?: number | null;
  expectedTotalLinks: number | null;
  admins: Array<{
    telegramUserId: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    photoUrl: string | null;
    activeLinksCount: number;
    revokedLinksCount: number;
  }>;
  links: Array<{
    url: string;
    title: string | null;
    telegramCreatorUserId: string;
    creatorUsername: string | null;
    creatorFirstName: string | null;
    creatorLastName: string | null;
    creatorPhotoUrl: string | null;
    creatorPhotoObserved?: boolean;
    createdAt: Date | null;
    startDate: Date | null;
    expireDate: Date | null;
    usageLimit: number | null;
    usage: number;
    requested: number;
    usageObserved?: boolean;
    requestedObserved?: boolean;
    joinedReadStartedAt?: Date;
    joinedReadFinishedAt?: Date;
    requestedReadStartedAt?: Date;
    requestedReadFinishedAt?: Date;
    requestNeeded: boolean;
    permanent: boolean;
    revoked: boolean;
    /** False when only the counters were confirmed and `revoked` is a guess. */
    revokedObserved?: boolean;
    joinedWithinPeriod?: number | null;
    pendingWithinPeriod?: number | null;
  }>;
  warnings: string[];
};
