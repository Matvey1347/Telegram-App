"use client";

import { channelName } from "@/lib/channel-name";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { ChannelPicker } from "./channel-picker";
import { Avatar, PickRow, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** My channels the partner post goes out in: the chosen ones in rows, the whole list one tap away. */
export function PublisherChannels({ channels, networks, value, onChange }: {
  channels: readonly TelegramChannel[];
  networks: readonly TelegramChannelNetworkOption[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const { say } = useCopy();
  const [open, setOpen] = useState(false);
  const chosen = channels.filter((channel) => value.includes(channel.id));
  return <>
    <h4 className={styles.title}>{say("Мои каналы", "My channels")}</h4>
    <div className={styles.group}>
      {chosen.map((channel) => <div key={channel.id} className={styles.row}>
        <Avatar channel name={channel.title} photoUrl={channel.photoUrl} />
        <span className={styles.grow}><b>{channelName(channel.title)}</b></span>
      </div>)}
      <PickRow title={chosen.length ? say("Сменить мои каналы", "Change my channels") : say("Выбрать мои каналы", "Choose my channels")}
        caption={say("в них выйдет пост партнёра", "the partner post goes out in them")} right={<ChevronRight size={18} />} onClick={() => setOpen(true)} />
    </div>
    {open && <Modal open title={say("Мои каналы", "My channels")} onClose={() => setOpen(false)} closeLabel={say("Назад", "Back")}
      footer={<Button className="w-full" onClick={() => setOpen(false)}>{say("Готово", "Done")}</Button>}>
      <ChannelPicker channels={channels} networks={networks} value={value} onChange={onChange} />
    </Modal>}
  </>;
}
