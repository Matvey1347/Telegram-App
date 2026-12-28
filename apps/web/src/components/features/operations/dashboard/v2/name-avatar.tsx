"use client";

import { useState } from "react";
import styles from "./today-v2.module.css";

export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase() || "•";
}

/** The colour that always belongs to the same name. */
export const nameHue = (name: string) => Array.from(name).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 360, 7);

/** A photo, or initials on a colour that always belongs to the same name. Always a circle; a channel differs by its darker placeholder. */
export function NameAvatar({ name, photoUrl, channel = false }: { name: string; photoUrl?: string | null; channel?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span aria-hidden className={styles.avatar} data-channel={channel} style={{ "--h": nameHue(name) } as React.CSSProperties}>
      {photoUrl && photoUrl !== failedUrl
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailedUrl(photoUrl)} />
        : channel ? initials(name).slice(0, 1) : initials(name)}
    </span>
  );
}
