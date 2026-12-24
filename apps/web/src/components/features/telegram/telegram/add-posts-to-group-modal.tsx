"use client";

import { useState } from "react";
import type { PostGroup, TelegramManagedPost } from "@/lib/api";
import { telegramChannelsApi } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { PostStatusIcon } from "./managed-post-presentation";
import { Button, EmptyState, Modal } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { useModalAction } from "@/hooks/use-modal-action";
import { useI18n } from "@/providers/i18n-provider";

export function AddPostsModal({
  group,
  posts,
  pagination,
  onPageChange,
  onPageSizeChange,
  loading,
  onClose,
  onAdded,
}: {
  group?: PostGroup;
  posts: TelegramManagedPost[];
  pagination?: Omit<
    Parameters<typeof Pagination>[0],
    "onPageChange" | "onPageSizeChange" | "loading"
  >;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  loading: boolean;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string[]>([]);
  const action = useModalAction();
  const available = posts.filter((post) => post.groupId !== group?.id);
  return (
    <Modal
      open
      onClose={onClose}
      title={t("telegram.posts.support.addPosts")}
      loading={action.pending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!group || !selected.length}
            loading={action.pending}
            onClick={() => {
              if (!group) return;
              void action.run(
                async () => {
                  await telegramChannelsApi.addPostsToGroup(group.id, selected);
                  await onAdded();
                },
                { successMessage: t("telegram.posts.support.postsAdded") },
              );
            }}
          >
            {t("telegram.posts.support.addSelected")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {available.length ? (
          available.map((post) => (
            <label
              key={post.id}
              className="flex items-center gap-3 rounded-lg border border-neutral-800 p-3"
            >
              <input
                type="checkbox"
                checked={selected.includes(post.id)}
                onChange={() =>
                  setSelected((current) =>
                    current.includes(post.id)
                      ? current.filter((id) => id !== post.id)
                      : [...current, post.id],
                  )
                }
              />
              <IconAvatar
                icon={post.iconPresentation}
                label={post.title}
                size="xs"
              />
              <span className="min-w-0 flex-1 truncate text-sm">
                {post.title}
              </span>
              <PostStatusIcon status={post.status} />
            </label>
          ))
        ) : (
          <EmptyState text={t("telegram.posts.support.noPostsAvailable")} />
        )}
        {pagination ? (
          <Pagination
            {...pagination}
            onPageChange={onPageChange}
            onPageSizeChange={onPageSizeChange}
            loading={loading}
          />
        ) : null}
      </div>
    </Modal>
  );
}
