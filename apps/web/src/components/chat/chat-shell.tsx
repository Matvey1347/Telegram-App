import type { ReactNode } from "react";
import styles from "./chat.module.css";
import { useUiText } from "@/i18n/ui-text";

/** Layout only: the host owns selection, URL navigation and data. */
export function ChatShell({
  list,
  thread,
  details,
  selected,
}: {
  list: ReactNode;
  thread: ReactNode;
  details?: ReactNode;
  selected: boolean;
}) {
  const tx = useUiText();
  return (
    <div className={styles.shell} data-chat-selected={selected}>
      <aside className={styles.conversations} data-chat-pane="list" aria-label={tx("Conversations")}>
        {list}
      </aside>
      <section className={styles.threadPane} data-chat-pane="thread" aria-label={tx("Conversation")}>
        {thread}
      </section>
      {details}
    </div>
  );
}
