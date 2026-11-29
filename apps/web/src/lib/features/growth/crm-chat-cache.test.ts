import { QueryClient } from "@tanstack/react-query";
import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { expect, it } from "vitest";
import { patchCrmPeerAvatar } from "./crm-chat-cache";
import type { CrmInboxData } from "./crm-inbox-cache";
import { telegramCrmKeys } from "./telegram-crm-query";

it("replaces a cached thumbnail in the chat header and list within the same workspace", () => {
  const client = new QueryClient();
  const photoUrl = "data:image/jpeg;base64,old-thumbnail";
  const peer = {
    id: "peer-a", telegramUserId: "123", username: null, firstName: null, lastName: null, photoUrl,
  };
  const row = { id: "chat-a", workspaceId: "workspace-a", peer } as CrmInboxConversationItem;
  const foreign = { ...row, id: "chat-b", workspaceId: "workspace-b" };
  const key = telegramCrmKeys.inboxConversationsList({ filter: "ALL" });
  const detail = telegramCrmKeys.conversationDetail(row.id);
  client.setQueryData<CrmInboxData>(key, {
    pageParams: [null],
    pages: [{ items: [row, foreign], hasMore: false, nextCursor: null }],
  });
  client.setQueryData(detail, row);
  const avatar = { type: "image", id: peer.id, url: "data:image/webp;base64,repaired" } as const;

  patchCrmPeerAvatar(client, row, avatar);

  expect(client.getQueryData(key)).toMatchObject({
    pages: [{ items: [{ peer: { photoUrl: avatar.url, avatarPresentation: avatar } }, { peer: { photoUrl } }] }],
  });
  expect(client.getQueryData(detail)).toMatchObject({ peer: { photoUrl: avatar.url, avatarPresentation: avatar } });
});
