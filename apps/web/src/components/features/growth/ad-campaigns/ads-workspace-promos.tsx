"use client";

import { type Promo } from "@/lib/api";
import {
  ErrorState,
  EmptyState,
  LoadingState,
  MasonryGrid,
} from "@/components/ui/primitives";
import { PromoCard } from "@/components/features/growth/ad-campaigns/promo-card";
import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

export function PromosSection({
  promos,
  loading,
  error,
  onEdit,
  onDelete,
  onToggleArchive,
  onToggleClient,
  access,
}: {
  access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined;
  promos: Promo[];
  loading: boolean;
  error: unknown;
  onEdit: (promo: Promo) => void;
  onDelete: (promo: Promo) => void;
  onToggleArchive: (promo: Promo) => void;
  onToggleClient: (promo: Promo) => void;
}) {
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? <ErrorState text="Failed to load promos." /> : null}
      {!loading && !error && !promos.length ? (
        <EmptyState text="No promos yet." />
      ) : null}
      {promos.length ? (
        <MasonryGrid className="xl:grid-cols-4">
          {promos.map((promo) => (
            <PromoCard
              key={promo.id}
              promo={promo}
              onEdit={workspaceCan(access, "advertising.editAny") ? () => onEdit(promo) : undefined}
              onDelete={workspaceCan(access, "advertising.deleteAny") ? () => onDelete(promo) : undefined}
              onToggleArchive={workspaceCan(access, "advertising.editAny") ? () => onToggleArchive(promo) : undefined}
              onToggleClient={workspaceCan(access, "advertising.editAny") ? () => onToggleClient(promo) : undefined}
              canSend={workspaceCan(access, "posts.create")}
            />
          ))}
        </MasonryGrid>
      ) : null}
    </>
  );
}
