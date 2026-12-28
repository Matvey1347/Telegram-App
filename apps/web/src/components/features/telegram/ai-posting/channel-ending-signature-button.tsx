"use client";

import { Button } from "@/components/ui/primitives";
import { appendChannelEndingSignature, channelEndingLink, type ChannelEndingSignatureSource } from "./channel-ending-signature";
import { useUiText } from "@/i18n/ui-text";

export function ChannelEndingSignatureButton({ ending, channel, onChange }: {
  ending: string;
  channel: ChannelEndingSignatureSource;
  onChange: (ending: string) => void;
}) {
  const tx = useUiText();
  const link = channelEndingLink(channel);
  const included = Boolean(link && ending.includes(link));
  return (
    <div className="space-y-1">
      <Button type="button" variant="secondary" disabled={!link || included} onClick={() => onChange(appendChannelEndingSignature(ending, channel))}>
        {included ? tx("The channel signature is already added") : tx("Add the channel icon and link")}
      </Button>
      {!link && <p className="text-xs text-neutral-500">{tx("Set the username or link in the channel settings.")}</p>}
    </div>
  );
}
