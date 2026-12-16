"use client";

import { useState } from "react";
import { normalizeInstagramProfile } from "@telegram-system/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, CustomSelect, FormField, Input, Modal, Textarea } from "@/components/ui/primitives";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmContactChannelMark, type CrmContactChannelName } from "./crm-contact-channel-mark";

export function CrmCreateClientDialog({ open, onClose, canEditAll }: {
  open: boolean;
  onClose: () => void;
  canEditAll: boolean;
}) {
  const queryClient = useQueryClient();
  const [clientForm, setClientForm] = useState({
    displayName: "",
    telegramUsername: "",
    phone: "",
    email: "",
    website: "",
    description: "",
  });
  const [newChannelName, setNewChannelName] =
    useState<CrmContactChannelName>("Telegram");
  const [newChannelValue, setNewChannelValue] = useState("");
  const [ownerMemberId, setOwnerMemberId] = useState("");
  const createClient = useMutation({
    mutationFn: () => {
      if (newChannelName === "Instagram" && newChannelValue.trim())
        normalizeInstagramProfile(newChannelValue);
      return telegramCrmApi.createContact({
        displayName: clientForm.displayName.trim(),
        telegramUsername:
          clientForm.telegramUsername.trim() ||
          (newChannelName === "Telegram" ? newChannelValue.trim() : null),
        phone: clientForm.phone.trim() || null,
        email: clientForm.email.trim() || null,
        website: clientForm.website.trim() || null,
        description: clientForm.description.trim() || null,
        ...(canEditAll && ownerMemberId ? { ownerMemberId } : {}),
      });
    },
    onSuccess: async (contact) => {
      if (newChannelValue.trim() && newChannelName !== "Telegram") {
        await telegramAdSalesApi.addAdvertiserContact(contact.id, {
          label: newChannelName,
          value: newChannelValue.trim(),
          type: newChannelName === "Instagram" ? "INSTAGRAM" : "OTHER",
          isPrimary: true,
        });
      }
      setClientForm({
        displayName: "",
        telegramUsername: "",
        phone: "",
        email: "",
        website: "",
        description: "",
      });
      setNewChannelName("Telegram");
      setNewChannelValue("");
      setOwnerMemberId("");
      onClose();
      await queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactLists(),
      });
    },
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add client"
      size="md"
      loading={createClient.isPending}
      footer={
        <div className="flex justify-end">
          <Button
            type="submit"
            form="crm-create-client-form"
            loading={createClient.isPending}
            disabled={!clientForm.displayName.trim()}
          >
            Add client
          </Button>
        </div>
      }
    >
      <form
        id="crm-create-client-form"
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (clientForm.displayName.trim()) createClient.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {canEditAll ? (
            <div className="sm:col-span-2">
              <FormField label="Owner">
                <MemberSelect
                  value={ownerMemberId}
                  onChange={setOwnerMemberId}
                  defaultToCurrent
                  allowAssignOthers
                />
              </FormField>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <div className="mb-1">
              <h3 className="text-sm font-semibold text-white">
                Contact channels
              </h3>
              <p className="text-xs text-neutral-500">
                Choose the first place where you contact this client. It
                becomes active.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
              <CustomSelect
                value={newChannelName}
                onChange={(value) =>
                  setNewChannelName(value as CrmContactChannelName)
                }
                ariaLabel="Contact channel"
                searchable={false}
                options={(
                  [
                    "Telegram",
                    "Instagram",
                    "WhatsApp",
                    "Threads",
                  ] as CrmContactChannelName[]
                ).map((channel) => ({
                  value: channel,
                  label: channel,
                  icon: (
                    <CrmContactChannelMark
                      channel={channel}
                      className="h-5 w-5"
                    />
                  ),
                }))}
              />
              <Input
                aria-label="Contact channel link"
                placeholder="Profile link or username"
                value={newChannelValue}
                onChange={(event) => setNewChannelValue(event.target.value)}
              />
            </div>
          </div>
          <FormField label="Name" required>
            <Input
              autoFocus
              required
              aria-label="Client name"
              value={clientForm.displayName}
              onChange={(event) =>
                setClientForm((current) => ({
                  ...current,
                  displayName: event.target.value,
                }))
              }
            />
          </FormField>
          <FormField label="Telegram username">
            <Input
              aria-label="Telegram username"
              placeholder="username"
              value={clientForm.telegramUsername}
              onChange={(event) =>
                setClientForm((current) => ({
                  ...current,
                  telegramUsername: event.target.value,
                }))
              }
            />
          </FormField>
          <FormField label="Phone">
            <Input
              aria-label="Phone"
              value={clientForm.phone}
              onChange={(event) =>
                setClientForm((current) => ({
                  ...current,
                  phone: event.target.value,
                }))
              }
            />
          </FormField>
          <FormField label="Email">
            <Input
              aria-label="Email"
              type="email"
              value={clientForm.email}
              onChange={(event) =>
                setClientForm((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Website">
              <Input
                aria-label="Website"
                value={clientForm.website}
                onChange={(event) =>
                  setClientForm((current) => ({
                    ...current,
                    website: event.target.value,
                  }))
                }
              />
            </FormField>
          </div>
          <div className="sm:col-span-2">
            <FormField label="Description">
              <Textarea
                aria-label="Description"
                rows={3}
                value={clientForm.description}
                onChange={(event) =>
                  setClientForm((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
              />
            </FormField>
          </div>
        </div>
        <p className="text-xs text-neutral-500">
          Tags and reminders can be added after creation.
        </p>
        {createClient.error ? (
          <p className="text-sm text-rose-300">
            Client could not be created.
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
