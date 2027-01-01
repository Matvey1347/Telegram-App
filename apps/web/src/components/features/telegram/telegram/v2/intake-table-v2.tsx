"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DashboardIntakeTableRow } from "@telegram-system/shared";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/v2/primitives";
import { getDashboardIntakeTable } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { dashboardKeys } from "@/lib/query-keys";
import { ActionRow, ChannelAvatarV2 } from "./channel-parts";
import styles from "./intake-table-v2.module.css";
import { useChannelText } from "./use-channel-text";

const HOURS = ["24", "48", "72"] as const;
const FIGURES = ["joined", "left", "remaining"] as const;

/** The admission test of every channel; the table loads when it is opened. */
export function IntakeTableEntryV2() {
  const { say } = useChannelText();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ActionRow title={say("channelsV2.intake")} caption={say("channelsV2.intakeAbout")} onClick={() => setOpen(true)} />
      <Modal open={open} title={say("channelsV2.intake")} closeLabel={say("channelsV2.close")} onClose={() => setOpen(false)}>
        {open ? <IntakeTable /> : null}
      </Modal>
    </>
  );
}

function IntakeTable() {
  const { say, day } = useChannelText();
  const query = useQuery({
    queryKey: dashboardKeys.intakeTable(),
    queryFn: getDashboardIntakeTable,
    staleTime: 300_000,
  });
  if (query.isError) return <ErrorState text={say("channelsV2.intakeFailed")} onRetry={() => void query.refetch()} />;
  if (!query.data) return <LoadingState />;
  if (!query.data.rows.length) return <EmptyState text={say("channelsV2.intakeEmpty")} />;
  const heads = { joined: say("channelsV2.intakeJoined"), left: say("channelsV2.intakeLeft"), remaining: say("channelsV2.intakeStayed") };
  return (
    <div data-nx-wide>
      <p className={styles.note}>{say("channelsV2.intakeMethod", { since: day(query.data.since) })}</p>
      {/* The table scrolls inside the window, so the page never does. */}
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={say("channelsV2.intake")}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>{say("channelsV2.intakeChannel")}</th>
              {HOURS.map((hours) => <th key={hours} scope="colgroup" colSpan={3}>{say("channelsV2.intakeWindow", { hours })}</th>)}
            </tr>
            <tr>{HOURS.flatMap((hours) => FIGURES.map((figure) => <th key={hours + figure} scope="col">{heads[figure]}</th>))}</tr>
          </thead>
          <tbody>{query.data.rows.map((row) => <IntakeRow key={row.id} row={row} />)}</tbody>
        </table>
      </div>
    </div>
  );
}

function IntakeRow({ row }: { row: DashboardIntakeTableRow }) {
  const { say, num } = useChannelText();
  const title = channelName(row.title);
  return (
    <tr>
      <th scope="row"><span className={styles.channel}><ChannelAvatarV2 channel={{ title, photoUrl: row.photoUrl }} /><span>{title}</span></span></th>
      {HOURS.flatMap((hours) => {
        const window = row.windows?.[hours];
        return FIGURES.map((figure) => (
          <td key={hours + figure}>
            {window ? num(window[figure]) : "—"}
            {window && !window.complete && figure === "joined" ? <small>{say("channelsV2.intakeRunning")}</small> : null}
          </td>
        ));
      })}
    </tr>
  );
}
