export type EditIdentity = {
  workspaceId: string;
  jobId: string;
  publicationId: string;
  channelId: string;
  postId: string;
  /** Immutable identifier of the complete intended edit. */
  intent: string;
};

export type EditObservationStore = {
  begin(identity: EditIdentity): Promise<'ACQUIRED' | 'UNKNOWN' | 'ACKED'>;
  acknowledge(identity: EditIdentity): Promise<void>;
};

/** A lost response or failed acknowledgement is never permission to edit again. */
export async function runObservedEdit(
  store: EditObservationStore,
  identity: EditIdentity,
  edit: () => Promise<unknown>,
): Promise<'ACKED' | 'UNKNOWN'> {
  const state = await store.begin(identity);
  if (state !== 'ACQUIRED') return state;
  try {
    await edit();
    await store.acknowledge(identity);
    return 'ACKED';
  } catch {
    return 'UNKNOWN';
  }
}
