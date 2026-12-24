"use client";

import { useState } from "react";
import styles from "./today-v2.module.css";

export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase() || "•";
}

/** A channel's photo, or its first letter on a colour that always belongs to the same name. */
export function NameAvatar({ name, photoUrl }: { name: string; photoUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const hue = Array.from(name).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 360, 7);
  return (
    <span aria-hidden className={styles.avatar} style={{ "--h": hue } as React.CSSProperties}>
      {photoUrl && photoUrl !== failedUrl
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photoUrl} alt="" loading="lazy" onError={() => setFailedUrl(photoUrl)} />
        : initials(name).slice(0, 1)}
    </span>
  );
}
