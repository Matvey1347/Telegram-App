import {
  runObservedEdit,
  type EditObservationStore,
} from './cross-promotion-edit-observation';

describe('partner post edit observation', () => {
  it('does not repeat an edit whose Telegram response was lost', async () => {
    let started = false;
    const store: EditObservationStore = {
      begin: () => {
        if (started) return Promise.resolve('UNKNOWN');
        started = true;
        return Promise.resolve('ACQUIRED');
      },
      acknowledge: () => Promise.resolve(),
    };
    const edit = jest.fn().mockRejectedValue(new Error('response lost'));
    const identity = {
      workspaceId: 'w',
      jobId: 'j',
      publicationId: 'p',
      channelId: 'c',
      postId: 'post',
      intent: 'v1',
    };

    await expect(runObservedEdit(store, identity, edit)).resolves.toBe(
      'UNKNOWN',
    );
    await expect(runObservedEdit(store, identity, edit)).resolves.toBe(
      'UNKNOWN',
    );
    expect(edit).toHaveBeenCalledTimes(1);
  });
});
