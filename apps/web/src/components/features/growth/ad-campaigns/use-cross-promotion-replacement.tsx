"use client";

import { useState } from "react";
import type { StepProblem } from "@/components/ui/v2/step-window";
import { CrossPromotionPublishConfirmation } from "./cross-promotion-publish-confirmation";

/**
 * Replacing a published post waits for the person's answer. `notice` is why a
 * confirmed replacement failed; it stays until the next save.
 */
export function useCrossPromotionReplacement({ isDraft, saving }: { isDraft: boolean; saving: boolean }) {
  const [publicationId, setPublicationId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  return {
    ask: (id: string) => setPublicationId(id),
    notice,
    clearNotice: () => setNotice(""),
    /** `onDone` runs only after a full replacement; without it the window itself shows the outcome. */
    dialog: (replace: (publicationId: string) => Promise<StepProblem | false | undefined>, onDone?: () => void) => (
      <CrossPromotionPublishConfirmation
        open={Boolean(publicationId)}
        isDraft={isDraft}
        saving={saving}
        onClose={() => setPublicationId(null)}
        onConfirm={() => {
          if (!publicationId) return;
          setPublicationId(null);
          void replace(publicationId).then((result) => {
            if (!onDone || result === false) return;
            if (result) setNotice(result.message);
            else onDone();
          });
        }}
      />
    ),
  };
}
