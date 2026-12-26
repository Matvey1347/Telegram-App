import type { AdHypothesis } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";

export function AdHypothesisAvatar({
  hypothesis,
  compactTable = false,
  displayName,
}: {
  hypothesis: AdHypothesis;
  compactTable?: boolean;
  displayName?: string;
}) {
  const channel =
    hypothesis.isSystem && hypothesis.systemScope?.kind === "channel"
      ? hypothesis.telegramChannel
      : null;

  if (channel) {
    if (compactTable) {
      const photo = channel.photoUrl ? { type: "image" as const, id: channel.id, name: channel.title, url: channel.photoUrl } : null;
      return <IconAvatar icon={photo ?? channel.presentationIconPresentation} label={channel.title} size="md" bordered={false} decorative className="!rounded-full" />;
    }
    return (
      <TelegramEntityAvatar
        imageUrl={channel.photoUrl}
        kind="channel"
        alt={channel.title}
        size="xs"
      />
    );
  }

  return hypothesis.iconPresentation || compactTable ? (
    <IconAvatar
      icon={hypothesis.iconPresentation}
      label={displayName ?? hypothesis.name}
      size={compactTable ? "md" : "xs"}
      bordered={false}
      className={compactTable ? "!rounded-full" : "!bg-transparent"}
    />
  ) : null;
}
