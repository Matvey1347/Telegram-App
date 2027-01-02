import { syncCrmDialogFolders } from './telegram-crm-folder-sync';
import { reconcileLeadsFolderStatus } from './telegram-crm-folder-leads-sync';
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, TelegramCrmReadState } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import type {
  TelegramCrmMtprotoCheckpoint,
  TelegramCrmMtprotoDialog,
  TelegramCrmMtprotoDialogFolder,
} from '@api/telegram/shared/mtproto/telegram-crm-mtproto.types';
import { guardCrmBlockedChats } from './telegram-crm-blocked-chats';
import { TelegramCrmMessageBatchWriter } from './telegram-crm-message-batch-writer.service';
import { wakeAudienceMessages } from './telegram-crm-audience-message-wake';

@Injectable()
export class TelegramCrmDialogBatchWriter {
  private readonly logger = new Logger(TelegramCrmDialogBatchWriter.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: TelegramCrmMessageBatchWriter,
  ) {}

  async store(context: {
    workspaceId: string;
    accountId: string;
    dialogs: TelegramCrmMtprotoDialog[];
    folders?: TelegramCrmMtprotoDialogFolder[];
    checkpoint?: TelegramCrmMtprotoCheckpoint;
    preserveUnread?: boolean;
    autoContact?: {
      ownerMemberId: string | null;
      createdByUserId: string | null;
      onlyNewConversations?: boolean;
    };
    advanceCheckpoint: (
      tx: Prisma.TransactionClient,
      value?: TelegramCrmMtprotoCheckpoint,
    ) => Promise<void>;
  }) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        // Chats removed for good are skipped before anything about them is written.
        const { blocked, allowedAt } = await guardCrmBlockedChats(
          tx,
          context,
          context.dialogs.map((item) => item.peer.telegramUserId),
        );
        if (blocked.size)
          context = {
            ...context,
            dialogs: context.dialogs.filter(
              (item) => !blocked.has(item.peer.telegramUserId),
            ),
          };
        // Folder reconciliation takes this lock before conversation rows.
        // Match that order when the import will update folder or mute data.
        if (
          context.folders !== undefined ||
          context.dialogs.some(
            (dialog) =>
              Array.isArray(dialog.folderMembershipIds ?? dialog.folderIds) ||
              dialog.muteUntil !== undefined,
          )
        ) {
          await acquirePostgresTransactionLock(
            tx,
            `crm-folders:${context.workspaceId}:${context.accountId}`,
          );
        }
        let importedPeers = 0;
        const telegramUserIds = [
          ...new Set(context.dialogs.map((item) => item.peer.telegramUserId)),
        ];
        if (telegramUserIds.length) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "TelegramCrmConversation" WHERE "workspaceId" = ${context.workspaceId} AND "telegramCrmPeerId" IN (SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${context.workspaceId} AND "telegramUserId" IN (${Prisma.join(telegramUserIds)})) ORDER BY "id" FOR UPDATE`,
          );
        }
        const existingPeers = await tx.telegramCrmPeer.findMany({
          where: {
            workspaceId: context.workspaceId,
            telegramUserId: { in: telegramUserIds },
          },
          select: {
            telegramUserId: true,
            isBot: true,
            username: true,
            firstName: true,
            lastName: true,
            photoUrl: true,
          },
        });
        const initialByTelegramId = new Map(
          existingPeers.map((peer) => [peer.telegramUserId, peer]),
        );
        const missing = context.dialogs.filter(
          (item) => !initialByTelegramId.has(item.peer.telegramUserId),
        );
        if (missing.length) {
          importedPeers = (
            await tx.telegramCrmPeer.createMany({
              data: missing.map(({ peer }) => ({
                workspaceId: context.workspaceId,
                telegramUserId: peer.telegramUserId,
                isBot: peer.isBot === true,
                username: peer.username,
                firstName: peer.firstName,
                lastName: peer.lastName,
                photoUrl: peer.photoUrl,
              })),
              skipDuplicates: true,
            })
          ).count;
        }
        if (telegramUserIds.length) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${context.workspaceId} AND "telegramUserId" IN (${Prisma.join(telegramUserIds)}) ORDER BY "id" FOR UPDATE`,
          );
        }
        const lockedPeers = await tx.telegramCrmPeer.findMany({
          where: {
            workspaceId: context.workspaceId,
            telegramUserId: { in: telegramUserIds },
          },
          select: {
            telegramUserId: true,
            username: true,
            firstName: true,
            lastName: true,
            photoUrl: true,
            isBot: true,
          },
        });
        const existingByTelegramId = new Map(
          lockedPeers.map((peer) => [peer.telegramUserId, peer]),
        );
        const changedPeerDialogs = context.dialogs.flatMap(({ peer }) => {
          const current = existingByTelegramId.get(peer.telegramUserId);
          if (!current) return [];
          const photoUrl =
            current.photoUrl?.startsWith('data:image/') &&
            (!peer.photoUrl?.startsWith('data:image/') ||
              (current.photoUrl.startsWith('data:image/webp;') &&
                !peer.photoUrl.startsWith('data:image/webp;')))
              ? current.photoUrl
              : peer.photoUrl;
          return current.username === peer.username &&
            current.firstName === peer.firstName &&
            current.lastName === peer.lastName &&
            current.isBot === (peer.isBot === true) &&
            current.photoUrl === photoUrl
            ? []
            : [{ ...peer, photoUrl }];
        });
        if (changedPeerDialogs.length) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "TelegramCrmPeer" AS peer
            SET
              "username" = incoming."username",
              "firstName" = incoming."firstName",
              "lastName" = incoming."lastName",
              "isBot" = incoming."isBot",
              "photoUrl" = CASE WHEN peer."photoUrl" LIKE 'data:image/webp;%'
                AND COALESCE(incoming."photoUrl", '') NOT LIKE 'data:image/webp;%'
                THEN peer."photoUrl" ELSE incoming."photoUrl" END,
              "updatedAt" = NOW()
            FROM (
              VALUES ${Prisma.join(
                changedPeerDialogs.map(
                  (peer) =>
                    Prisma.sql`(
                    CAST(${peer.telegramUserId} AS TEXT),
                    CAST(${peer.username} AS TEXT),
                    CAST(${peer.firstName} AS TEXT),
                    CAST(${peer.lastName} AS TEXT),
                    CAST(${peer.photoUrl} AS TEXT),
                    CAST(${peer.isBot === true} AS BOOLEAN)
                  )`,
                ),
              )}
            ) AS incoming("telegramUserId", "username", "firstName", "lastName", "photoUrl", "isBot")
            WHERE peer."workspaceId" = ${context.workspaceId}
              AND peer."telegramUserId" = incoming."telegramUserId"
          `);
        }
        let peers = await tx.telegramCrmPeer.findMany({
          where: {
            workspaceId: context.workspaceId,
            telegramUserId: { in: telegramUserIds },
          },
          select: { id: true, telegramUserId: true, contactId: true },
        });
        if (peers.length) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "TelegramCrmPeer" WHERE "workspaceId" = ${context.workspaceId} AND "id" IN (${Prisma.join(peers.map((peer) => peer.id))}) ORDER BY "id" FOR UPDATE`,
          );
          peers = await tx.telegramCrmPeer.findMany({
            where: {
              workspaceId: context.workspaceId,
              telegramUserId: { in: telegramUserIds },
            },
            select: { id: true, telegramUserId: true, contactId: true },
          });
        }
        const botIds = new Set(
          context.dialogs.flatMap(({ peer }) =>
            peer.isBot ? [peer.telegramUserId] : [],
          ),
        );
        const existingConversationPeers =
          context.autoContact?.onlyNewConversations && peers.length
            ? await tx.telegramCrmConversation.findMany({
                where: {
                  workspaceId: context.workspaceId,
                  telegramCrmPeerId: { in: peers.map((peer) => peer.id) },
                },
                select: { telegramCrmPeerId: true },
                distinct: ['telegramCrmPeerId'],
              })
            : [];
        const existingConversationPeerIds = new Set(
          existingConversationPeers.map((row) => row.telegramCrmPeerId),
        );
        const unlinkedPeers = context.autoContact
          ? peers.filter(
              (peer) =>
                !peer.contactId &&
                !botIds.has(peer.telegramUserId) &&
                !existingConversationPeerIds.has(peer.id),
            )
          : [];
        if (unlinkedPeers.length && context.autoContact) {
          const dialogByUserId = new Map(
            context.dialogs.map((dialog) => [
              dialog.peer.telegramUserId,
              dialog,
            ]),
          );
          const normalizedUsername = (value: string | null | undefined) =>
            value?.trim().replace(/^@+/, '').toLowerCase() || null;
          const usernames = [
            ...new Set(
              unlinkedPeers.flatMap((peer) => {
                const username = normalizedUsername(
                  dialogByUserId.get(peer.telegramUserId)?.peer.username,
                );
                return username ? [username] : [];
              }),
            ),
          ];
          const normalizedPhone = (value: string | null | undefined) =>
            value?.replace(/[^\d]/g, '') || null;
          const phones = [
            ...new Set(
              unlinkedPeers.flatMap((peer) => {
                const phone = normalizedPhone(
                  dialogByUserId.get(peer.telegramUserId)?.peer.phone,
                );
                return phone ? [phone] : [];
              }),
            ),
          ];
          const matchingContacts =
            usernames.length || phones.length
              ? await tx.telegramAdvertiser.findMany({
                  where: {
                    workspaceId: context.workspaceId,
                    OR: [
                      ...usernames.flatMap((username) => [
                        {
                          telegramUsername: {
                            equals: username,
                            mode: 'insensitive' as const,
                          },
                        },
                        {
                          telegramUsername: {
                            equals: `@${username}`,
                            mode: 'insensitive' as const,
                          },
                        },
                      ]),
                      ...phones.flatMap((phone) => [
                        { phone: { equals: phone } },
                        { phone: { equals: `+${phone}` } },
                      ]),
                    ],
                  },
                  select: { id: true, telegramUsername: true, phone: true },
                })
              : [];
          if (matchingContacts.length) {
            await tx.$queryRaw(
              Prisma.sql`SELECT "id" FROM "TelegramAdvertiser" WHERE "workspaceId" = ${context.workspaceId} AND "id" IN (${Prisma.join(matchingContacts.map((contact) => contact.id))}) ORDER BY "id" FOR UPDATE`,
            );
          }
          const eligibleContacts = matchingContacts.length
            ? await tx.telegramAdvertiser.findMany({
                where: {
                  workspaceId: context.workspaceId,
                  id: { in: matchingContacts.map((contact) => contact.id) },
                  crmPeers: { none: {} },
                },
                select: { id: true, telegramUsername: true, phone: true },
              })
            : [];
          const contactIdByUsername = new Map<string, string>();
          const ambiguousUsernames = new Set<string>();
          for (const contact of eligibleContacts) {
            const username = normalizedUsername(contact.telegramUsername);
            if (!username) continue;
            const existingContactId = contactIdByUsername.get(username);
            if (existingContactId && existingContactId !== contact.id) {
              ambiguousUsernames.add(username);
              contactIdByUsername.delete(username);
            } else if (!ambiguousUsernames.has(username)) {
              contactIdByUsername.set(username, contact.id);
            }
          }
          const contactIdByPhone = new Map<string, string>();
          const ambiguousPhones = new Set<string>();
          for (const contact of eligibleContacts) {
            const phone = normalizedPhone(contact.phone);
            if (!phone) continue;
            const existingContactId = contactIdByPhone.get(phone);
            if (existingContactId && existingContactId !== contact.id) {
              ambiguousPhones.add(phone);
              contactIdByPhone.delete(phone);
            } else if (!ambiguousPhones.has(phone)) {
              contactIdByPhone.set(phone, contact.id);
            }
          }
          const matchedContactIdByPeerId = new Map<string, string>();
          const claimedContacts = new Set<string>();
          for (const peer of unlinkedPeers) {
            const dialog = dialogByUserId.get(peer.telegramUserId)!;
            const username = normalizedUsername(dialog.peer.username);
            const phone = normalizedPhone(dialog.peer.phone);
            const contactId =
              (username ? contactIdByUsername.get(username) : undefined) ??
              (phone ? contactIdByPhone.get(phone) : undefined);
            if (contactId && !claimedContacts.has(contactId)) {
              matchedContactIdByPeerId.set(peer.id, contactId);
              claimedContacts.add(contactId);
            }
          }
          const peersNeedingContact = unlinkedPeers.filter(
            (peer) => !matchedContactIdByPeerId.has(peer.id),
          );
          const contactIdByPeerId = new Map(
            peersNeedingContact.map((peer) => [peer.id, randomUUID()]),
          );
          if (peersNeedingContact.length) {
            await tx.telegramAdvertiser.createMany({
              data: peersNeedingContact.map((peer) => {
                const dialog = dialogByUserId.get(peer.telegramUserId)!;
                const displayName =
                  [dialog.peer.firstName, dialog.peer.lastName]
                    .filter(Boolean)
                    .join(' ')
                    .trim() ||
                  (dialog.peer.username ? `@${dialog.peer.username}` : null) ||
                  `Telegram ${dialog.peer.telegramUserId}`;
                return {
                  id: contactIdByPeerId.get(peer.id)!,
                  workspaceId: context.workspaceId,
                  displayName,
                  telegramUsername: dialog.peer.username,
                  phone: dialog.peer.phone ?? null,
                  source: 'TELEGRAM_MTPROTO_IMPORT',
                  isAutoCreated: true,
                  ownerMemberId: context.autoContact!.ownerMemberId,
                  createdByUserId: context.autoContact!.createdByUserId,
                };
              }),
            });
          }
          const peerContactLinks = [
            ...matchedContactIdByPeerId,
            ...contactIdByPeerId,
          ];
          if (peerContactLinks.length) {
            await tx.$executeRaw(Prisma.sql`
            UPDATE "TelegramCrmPeer" AS peer
            SET "contactId" = links."contactId", "updatedAt" = NOW()
            FROM (
              VALUES ${Prisma.join(
                peerContactLinks.map(
                  ([peerId, contactId]) =>
                    Prisma.sql`(${peerId}, ${contactId})`,
                ),
              )}
            ) AS links("id", "contactId")
            WHERE peer."id" = links."id"
              AND peer."workspaceId" = ${context.workspaceId}
              AND peer."contactId" IS NULL
          `);
          }
          peers = peers.map((peer) => ({
            ...peer,
            contactId:
              peer.contactId ??
              matchedContactIdByPeerId.get(peer.id) ??
              contactIdByPeerId.get(peer.id) ??
              null,
          }));
        }
        const dialogByTelegramUserId = new Map(
          context.dialogs.map((dialog) => [dialog.peer.telegramUserId, dialog]),
        );
        const phonesToFill = peers.flatMap((peer) => {
          const phone = dialogByTelegramUserId.get(peer.telegramUserId)?.peer
            .phone;
          return peer.contactId && phone
            ? [[peer.contactId, phone] as const]
            : [];
        });
        if (phonesToFill.length) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "TelegramAdvertiser" AS contact
            SET "phone" = incoming."phone", "updatedAt" = NOW()
            FROM (
              VALUES ${Prisma.join(
                phonesToFill.map(
                  ([contactId, phone]) => Prisma.sql`(${contactId}, ${phone})`,
                ),
              )}
            ) AS incoming("id", "phone")
            WHERE contact."id" = incoming."id"
              AND contact."workspaceId" = ${context.workspaceId}
              AND (contact."phone" IS NULL OR contact."phone" = '')
          `);
        }
        const peerByTelegramId = new Map(
          peers.map((peer) => [peer.telegramUserId, peer]),
        );
        const importedConversations = (
          await tx.telegramCrmConversation.createMany({
            data: context.dialogs.map((dialog) => {
              const peer = peerByTelegramId.get(dialog.peer.telegramUserId)!;
              return {
                workspaceId: context.workspaceId,
                telegramCrmPeerId: peer.id,
                contactId: peer.contactId,
                mtprotoAccountId: context.accountId,
                telegramDialogId: dialog.telegramDialogId,
                telegramAccessHash: dialog.peer.telegramAccessHash,
                messagesHiddenBefore:
                  allowedAt.get(dialog.peer.telegramUserId) ?? null,
                unreadCount: context.preserveUnread ? 0 : dialog.unreadCount,
                readState:
                  !context.preserveUnread && dialog.unreadCount > 0
                    ? TelegramCrmReadState.UNREAD
                    : TelegramCrmReadState.READ,
              };
            }),
            skipDuplicates: true,
          })
        ).count;
        const conversations = await tx.telegramCrmConversation.findMany({
          where: {
            workspaceId: context.workspaceId,
            mtprotoAccountId: context.accountId,
            telegramCrmPeerId: { in: peers.map((peer) => peer.id) },
          },
          select: {
            id: true,
            telegramCrmPeerId: true,
            telegramAccessHash: true,
            unreadCount: true,
            contactId: true,
            lastMessageAt: true,
            lastInboundAt: true,
            lastOutboundAt: true,
            contact: { select: { ownerMemberId: true } },
          },
        });
        const conversationByPeerId = new Map(
          conversations.map((conversation) => [
            conversation.telegramCrmPeerId,
            conversation,
          ]),
        );
        await syncCrmDialogFolders(
          tx,
          context,
          new Map(
            peers.map((peer) => [
              peer.telegramUserId,
              conversationByPeerId.get(peer.id)!.id,
            ]),
          ),
        );
        const changedConversations = context.dialogs.flatMap((dialog) => {
          const peer = peerByTelegramId.get(dialog.peer.telegramUserId)!;
          const conversation = conversationByPeerId.get(peer.id)!;
          const updateContact = conversation.contactId !== peer.contactId;
          const updateAccessHash =
            conversation.telegramAccessHash !== dialog.peer.telegramAccessHash;
          const updateUnread =
            !context.preserveUnread &&
            conversation.unreadCount !== dialog.unreadCount;
          if (!updateContact && !updateAccessHash && !updateUnread) return [];
          if (updateContact) conversation.contactId = peer.contactId;
          if (updateAccessHash) {
            conversation.telegramAccessHash = dialog.peer.telegramAccessHash;
          }
          if (updateUnread) conversation.unreadCount = dialog.unreadCount;
          return [
            {
              id: conversation.id,
              contactId: peer.contactId,
              accessHash: dialog.peer.telegramAccessHash,
              unreadCount: dialog.unreadCount,
              updateContact,
              updateAccessHash,
              updateUnread,
            },
          ];
        });
        if (changedConversations.length) {
          await tx.$executeRaw(Prisma.sql`
            UPDATE "TelegramCrmConversation" AS conversation
            SET
              "contactId" = CASE WHEN incoming."updateContact" THEN incoming."contactId" ELSE conversation."contactId" END,
              "audienceReconcilePending" = CASE WHEN incoming."updateContact" THEN incoming."contactId" IS NOT NULL ELSE conversation."audienceReconcilePending" END,
              "audienceReconcileRetryAt" = CASE WHEN incoming."updateContact" THEN NULL ELSE conversation."audienceReconcileRetryAt" END,
              "telegramAccessHash" = CASE WHEN incoming."updateAccessHash" THEN incoming."accessHash" ELSE conversation."telegramAccessHash" END,
              "unreadCount" = CASE WHEN incoming."updateUnread" THEN incoming."unreadCount" ELSE conversation."unreadCount" END,
              "readState" = CASE
                WHEN NOT incoming."updateUnread" THEN conversation."readState"
                WHEN incoming."unreadCount" > 0 THEN 'UNREAD'::"TelegramCrmReadState"
                ELSE 'READ'::"TelegramCrmReadState"
              END,
              "updatedAt" = NOW()
            FROM (
              VALUES ${Prisma.join(
                changedConversations.map(
                  (item) =>
                    Prisma.sql`(
                    CAST(${item.id} AS TEXT),
                    CAST(${item.contactId} AS TEXT),
                    CAST(${item.accessHash} AS TEXT),
                    CAST(${item.unreadCount} AS INTEGER),
                    CAST(${item.updateContact} AS BOOLEAN),
                    CAST(${item.updateAccessHash} AS BOOLEAN),
                    CAST(${item.updateUnread} AS BOOLEAN)
                  )`,
                ),
              )}
            ) AS incoming("id", "contactId", "accessHash", "unreadCount", "updateContact", "updateAccessHash", "updateUnread")
            WHERE conversation."id" = incoming."id"
              AND conversation."workspaceId" = ${context.workspaceId}
          `);
        }
        const stored = await this.messages.store(
          tx,
          context,
          context.dialogs.flatMap((dialog) => {
            if (!dialog.lastMessage) return [];
            const peer = peerByTelegramId.get(dialog.peer.telegramUserId)!;
            return [
              {
                conversation: conversationByPeerId.get(peer.id)!,
                message: dialog.lastMessage,
              },
            ];
          }),
          'snapshot',
        );
        const invalidatedNotificationMemberIds = context.preserveUnread
          ? []
          : await this.messages.reconcileIncomingNotificationGroups(
              tx,
              context.workspaceId,
              context.dialogs.map((dialog) => {
                const peer = peerByTelegramId.get(dialog.peer.telegramUserId)!;
                const conversation = conversationByPeerId.get(peer.id)!;
                return {
                  conversationId: conversation.id,
                  contactId: conversation.contactId,
                  unreadCount: dialog.unreadCount,
                };
              }),
            );
        await context.advanceCheckpoint(tx, context.checkpoint);
        return {
          importedPeers,
          importedConversations,
          stored,
          invalidatedNotificationMemberIds,
          conversationIds: conversations.map((conversation) => conversation.id),
          linksChanged: changedConversations.some(
            (conversation) => conversation.updateContact,
          ),
        };
      },
      { timeout: 30_000 },
    );
    this.messages.emitAfterCommit(
      context.workspaceId,
      result.stored,
      'snapshot',
    );
    if (result.linksChanged) wakeAudienceMessages();
    this.messages.invalidateContactReadCache(context.workspaceId);
    this.messages.emitNotificationInvalidationsAfterCommit(
      context.workspaceId,
      result.invalidatedNotificationMemberIds,
    );
    const hasFolderData =
      context.folders !== undefined ||
      context.dialogs.some((dialog) =>
        Array.isArray(dialog.folderMembershipIds ?? dialog.folderIds),
      );
    if (hasFolderData || result.linksChanged) {
      try {
        const changed = await reconcileLeadsFolderStatus(
          this.prisma,
          {
            workspaceId: context.workspaceId,
            mtprotoAccountId: context.accountId,
          },
          result.conversationIds,
          context.folders !== undefined,
        );
        if (changed)
          this.messages.invalidateContactReadCache(context.workspaceId);
      } catch {
        this.logger.warn(
          'CRM folder status reconciliation failed; scheduling retry',
        );
        try {
          await this.prisma.telegramCrmAccountSyncState.upsert({
            where: {
              mtprotoAccountId: context.accountId,
              workspaceId: context.workspaceId,
            },
            create: {
              mtprotoAccountId: context.accountId,
              workspaceId: context.workspaceId,
              folderRefreshVersion: 1,
            },
            update: { folderRefreshVersion: { increment: 1 } },
          });
        } catch {
          this.logger.error('CRM folder status retry could not be recorded');
        }
      }
    }
    return {
      importedPeers: result.importedPeers,
      importedConversations: result.importedConversations,
      importedMessages: result.stored.created.length,
    };
  }
}
