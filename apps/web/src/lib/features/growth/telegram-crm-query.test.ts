import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type {
  CrmContactListItem,
  CrmContactsListResult,
} from "@telegram-system/shared";
import {
  applyCrmReplyMessage,
  patchCrmContactCaches,
  patchCrmInboxPeer,
  removeCrmInboxPeer,
  telegramCrmKeys,
} from "./telegram-crm-query";

const params = { page: 1, pageSize: 12 };
const contact = {
  id: "contact-1",
  replySummary: {
    status: "NONE",
    inboundMessageCount: 0,
    outboundMessageCount: 0,
    countsComplete: false,
    unreadCount: 0,
    muted: true,
  },
} as CrmContactListItem;

function setup() {
  const client = new QueryClient();
  client.setQueryData<CrmContactsListResult>(
    telegramCrmKeys.contactList(params),
    {
      items: [contact],
      availableTags: [],
      counts: { tagged: 1, untagged: 0 },
      pagination: {
        page: 1,
        pageSize: 12,
        totalItems: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    },
  );
  return client;
}

function current(client: QueryClient) {
  return client.getQueryData<CrmContactsListResult>(
    telegramCrmKeys.contactList(params),
  )!.items[0].replySummary;
}

describe("CRM live reply summary cache", () => {
  it("turns a first live inbound message into an urgent unmuted reply state", () => {
    const client = setup();

    applyCrmReplyMessage(client, "contact-1", "INBOUND");

    expect(current(client)).toMatchObject({
      status: "FIRST_INBOUND_UNREAD",
      inboundMessageCount: 1,
      outboundMessageCount: 0,
      unreadCount: 1,
      muted: false,
    });
  });

  it("changes an unanswered state to waiting for the client after an outgoing reply", () => {
    const client = setup();
    applyCrmReplyMessage(client, "contact-1", "INBOUND");

    applyCrmReplyMessage(client, "contact-1", "OUTBOUND");

    expect(current(client)).toMatchObject({
      status: "WAITING_FOR_CLIENT",
      inboundMessageCount: 1,
      outboundMessageCount: 1,
      muted: false,
    });
  });
});

describe("CRM inbox peer cache updates", () => {
  it("patches and removes the matching peer across inbox lists without changing other rows", () => {
    const client = new QueryClient();
    const first = telegramCrmKeys.inboxList({ page: 1, pageSize: 12 });
    const second = telegramCrmKeys.inboxList({ page: 2, pageSize: 12 });
    const page = {
      items: [{ peer: { id: "peer-1" }, unreadCount: 2 }, { peer: { id: "peer-2" }, unreadCount: 4 }],
      pagination: { totalItems: 2 },
    };
    client.setQueryData(first, page);
    client.setQueryData(second, page);

    patchCrmInboxPeer(client, "peer-1", { unreadCount: 0 });
    for (const key of [first, second]) {
      expect(client.getQueryData(key)).toMatchObject({
        items: [{ peer: { id: "peer-1" }, unreadCount: 0 }, { peer: { id: "peer-2" }, unreadCount: 4 }],
        pagination: { totalItems: 2 },
      });
    }
    removeCrmInboxPeer(client, "peer-1");
    for (const key of [first, second]) {
      expect(client.getQueryData(key)).toMatchObject({
        items: [{ peer: { id: "peer-2" }, unreadCount: 4 }],
        pagination: { totalItems: 1 },
      });
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });
});

describe("CRM contact cache updates", () => {
  it("moves a changed contact out of its old stage locally without invalidating or refetching lists", () => {
    const client = new QueryClient();
    const allKey = telegramCrmKeys.contactList(params);
    const newKey = telegramCrmKeys.contactList({ ...params, stage: "NEW" });
    const listedContact = { ...contact, stage: "NEW" as const };
    const page = (totalItems: number): CrmContactsListResult => ({
      items: [listedContact],
      availableTags: [],
      counts: { tagged: totalItems, untagged: 0 },
      pagination: {
        page: 1,
        pageSize: 12,
        totalItems,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });
    client.setQueryData(allKey, page(86));
    client.setQueryData(newKey, page(12));

    patchCrmContactCaches(client, {
      id: listedContact.id,
      stage: "LEAD",
    });

    expect(
      client.getQueryData<CrmContactsListResult>(allKey)?.items[0].stage,
    ).toBe("LEAD");
    expect(client.getQueryData<CrmContactsListResult>(newKey)).toMatchObject({
      items: [],
      pagination: {
        totalItems: 11,
        totalPages: 1,
        hasNextPage: false,
      },
    });
    expect(client.getQueryState(allKey)?.isInvalidated).toBe(false);
    expect(client.getQueryState(newKey)?.isInvalidated).toBe(false);
  });
});
