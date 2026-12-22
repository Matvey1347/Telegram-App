import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type {
  CrmContactDetail,
  CrmContactsListResult,
  CrmConversationListItem,
  CrmConversationsListResult,
  CrmMessageListItem,
  CrmMessagesCursorPage,
} from "@telegram-system/shared";
import {
  appendCrmMessage,
  applyCrmReplyMessage,
  changeCrmContactUnread,
  reconcileCrmConversationUnread,
  markOptimisticCrmMessageFailed,
  reconcileCrmMessage,
  telegramCrmKeys,
} from "./telegram-crm-query";

type Data = InfiniteData<CrmMessagesCursorPage, string | null>;
const conv = "conv-1";

function msg(id: string, extra: Partial<CrmMessageListItem> = {}) {
  return { id, conversationId: conv, clientIdempotencyKey: null, deliveryState: "SENT", ...extra } as CrmMessageListItem;
}
function seed(pages: CrmMessageListItem[][]) {
  const client = new QueryClient();
  client.setQueryData<Data>(telegramCrmKeys.messagesInfinite(conv), {
    pages: pages.map((items, i) => ({ items, nextCursor: i < pages.length - 1 ? `c${i}` : null, hasMore: i < pages.length - 1 })),
    pageParams: pages.map((_, i) => (i === 0 ? null : `c${i - 1}`)),
  });
  return client;
}
const read = (c: QueryClient) => c.getQueryData<Data>(telegramCrmKeys.messagesInfinite(conv))!;

describe("CRM message cache patches", () => {
  it("creates a first page when nothing is cached and ignores duplicates by id or idempotency key", () => {
    const client = new QueryClient();
    appendCrmMessage(client, conv, msg("a", { clientIdempotencyKey: "k" }));
    expect(read(client).pages[0].items.map((m) => m.id)).toEqual(["a"]);
    appendCrmMessage(client, conv, msg("a"));
    appendCrmMessage(client, conv, msg("b", { clientIdempotencyKey: "k" }));
    expect(read(client).pages[0].items).toHaveLength(1);
  });

  it("appends to the first page only, keeping pagination across several pages", () => {
    const client = seed([[msg("a")], [msg("old")]]);
    appendCrmMessage(client, conv, msg("b"));
    const data = read(client);
    expect(data.pages[0].items.map((m) => m.id)).toEqual(["a", "b"]);
    expect(data.pages[1].items.map((m) => m.id)).toEqual(["old"]);
    expect(data.pages[0].nextCursor).toBe("c0");
  });

  it("replaces the optimistic message with the server one by idempotency key", () => {
    const client = seed([[msg("optimistic:k", { clientIdempotencyKey: "k", deliveryState: "PENDING" as never })]]);
    reconcileCrmMessage(client, conv, msg("real", { clientIdempotencyKey: "k" }));
    expect(read(client).pages[0].items.map((m) => m.id)).toEqual(["real"]);
  });

  it("appends an unknown message, does nothing without cache, keeps deleted and newer-edited items", () => {
    const empty = new QueryClient();
    reconcileCrmMessage(empty, conv, msg("x"));
    expect(empty.getQueryData(telegramCrmKeys.messagesInfinite(conv))).toBeUndefined();
    const client = seed([[msg("a", { deletedAt: "2026-01-01" } as never), msg("e", { editedAt: "2026-01-02" } as never)]]);
    reconcileCrmMessage(client, conv, msg("z"));
    reconcileCrmMessage(client, conv, msg("a"));
    reconcileCrmMessage(client, conv, msg("e", { editedAt: "2026-01-01" } as never));
    const items = read(client).pages[0].items;
    expect(items.map((m) => m.id)).toEqual(["a", "e", "z"]);
    expect((items[0] as { deletedAt?: string }).deletedAt).toBe("2026-01-01");
    expect((items[1] as { editedAt?: string }).editedAt).toBe("2026-01-02");
  });

  it("marks only the optimistic message of that key as failed (rollback state)", () => {
    const client = seed([[msg("optimistic:k"), msg("optimistic:other")], [msg("old")]]);
    markOptimisticCrmMessageFailed(client, conv, "k");
    const data = read(client);
    expect(data.pages[0].items.map((m) => m.deliveryState)).toEqual(["FAILED", "SENT"]);
    expect(data.pages[1].items[0].deliveryState).toBe("SENT");
  });
});

describe("CRM unread cache patches", () => {
  const detail = (unreadCount: number) =>
    ({ id: "contact-1", unreadCount }) as CrmContactDetail;
  const conversation = (unreadCount: number) =>
    ({ id: conv, unreadCount, readState: "UNREAD" }) as CrmConversationListItem;

  it("changes contact unread by a delta and never goes below zero", () => {
    const client = new QueryClient();
    client.setQueryData(telegramCrmKeys.contactDetail("contact-1"), detail(2));
    changeCrmContactUnread(client, "contact-1", -5);
    expect(
      client.getQueryData<CrmContactDetail>(telegramCrmKeys.contactDetail("contact-1"))!.unreadCount,
    ).toBe(0);
    changeCrmContactUnread(client, "missing", 1);
    expect(client.getQueryData(telegramCrmKeys.contactDetail("missing"))).toBeUndefined();
  });

  it("reconciles conversation unread across list and detail caches and shifts the contact by the difference", () => {
    const client = new QueryClient();
    client.setQueryData(telegramCrmKeys.contactDetail("contact-1"), detail(3));
    client.setQueryData(telegramCrmKeys.conversationDetail(conv), conversation(3));
    client.setQueryData<CrmConversationsListResult>(
      telegramCrmKeys.conversationList({ page: 1, pageSize: 12 } as never),
      { items: [conversation(3)] } as CrmConversationsListResult,
    );
    reconcileCrmConversationUnread(client, conv, "contact-1", 0);
    const direct = client.getQueryData<CrmConversationListItem>(telegramCrmKeys.conversationDetail(conv))!;
    expect(direct).toMatchObject({ unreadCount: 0, readState: "READ" });
    const listed = client.getQueryData<CrmConversationsListResult>(
      telegramCrmKeys.conversationList({ page: 1, pageSize: 12 } as never),
    )!;
    expect(listed.items[0]).toMatchObject({ unreadCount: 0, readState: "READ" });
    expect(
      client.getQueryData<CrmContactDetail>(telegramCrmKeys.contactDetail("contact-1"))!.unreadCount,
    ).toBe(0);
  });
});

describe("CRM reply summary across several cached lists", () => {
  it("updates the contact in every cached contact list and leaves other contacts untouched", () => {
    const client = new QueryClient();
    const row = (id: string) =>
      ({
        id,
        replySummary: { status: "NONE", inboundMessageCount: 0, outboundMessageCount: 0, unreadCount: 0, muted: true },
      }) as never;
    const keys = [
      telegramCrmKeys.contactList({ page: 1, pageSize: 12 } as never),
      telegramCrmKeys.contactList({ page: 1, pageSize: 50 } as never),
    ];
    for (const key of keys) {
      client.setQueryData<CrmContactsListResult>(key, { items: [row("c1"), row("c2")] } as unknown as CrmContactsListResult);
    }
    applyCrmReplyMessage(client, "c1", "INBOUND");
    for (const key of keys) {
      const [c1, c2] = client.getQueryData<CrmContactsListResult>(key)!.items;
      expect(c1.replySummary).toMatchObject({
        inboundMessageCount: 1,
        unreadCount: 1,
        muted: false,
        status: "FIRST_INBOUND_UNREAD",
      });
      expect(c2.replySummary.inboundMessageCount).toBe(0);
    }
  });
});
