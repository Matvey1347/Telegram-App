import type { PrismaService } from '../../../prisma/prisma.service';
import type { Prisma } from '@prisma/client';
import { assertNoProtectedNativePublicationAliases } from './telegram-managed-post-ownership';
import {
  FOLDER_NATIVE_CANCEL_PREFIX,
  assertNativeCancellationPublicationStillVerified,
} from './telegram-managed-post-native-cancellation-proof';

type Post = Parameters<
  typeof assertNativeCancellationPublicationStillVerified
>[1][number] & {
  id: string;
  telegramChannelId: string;
  telegramMessageIds: string[];
  deliveryClaimOwner: string | null;
};

export async function verifyPublishedDeletionMutation(
  prisma: PrismaService,
  workspaceId: string,
  posts: Post[],
  beforeRemoteMutation?: (
    tx?: Prisma.TransactionClient,
    managedPostIds?: string[],
  ) => Promise<void>,
) {
  await assertNoProtectedNativePublicationAliases(prisma, workspaceId, posts);
  const ids = posts.map(({ id }) => id);
  const cancellation = posts.filter((post) =>
    post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX),
  );
  if (!cancellation.length) {
    await beforeRemoteMutation?.(undefined, ids);
    return;
  }
  await prisma.$transaction(async (tx) => {
    await beforeRemoteMutation?.(tx, ids);
    await assertNativeCancellationPublicationStillVerified(tx, cancellation);
  });
}
