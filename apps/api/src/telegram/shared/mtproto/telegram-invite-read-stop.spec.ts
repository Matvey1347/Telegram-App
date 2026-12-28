import { InviteReadPass, inviteReadStop } from './telegram-invite-read-stop';

describe('invite read stop signal', () => {
  it('recognizes a flood warning even when its duration is unavailable', () => {
    expect(inviteReadStop('FLOOD_WAIT')).toMatchObject({
      kind: 'flood',
      seconds: null,
    });
  });

  it('recognizes Telegram error codes stored separately from the message', () => {
    expect(
      inviteReadStop(
        Object.assign(new Error('limited'), { errorMessage: 'FLOOD_WAIT' }),
      ),
    ).toMatchObject({ kind: 'flood', seconds: null });
  });

  it('retains the wait duration stored only in Telegram errorMessage', () => {
    expect(
      inviteReadStop(
        Object.assign(new Error('limited'), { errorMessage: 'FLOOD_WAIT_42' }),
      ),
    ).toMatchObject({ kind: 'flood', seconds: 42 });
  });

  it('keeps the first stop across a single read pass', () => {
    const pass = new InviteReadPass();
    const first = pass.record(new Error('lookup timed out'));
    pass.record(Object.assign(new Error('FLOOD'), { seconds: 30 }));
    expect(pass.stopped).toBe(first);
    expect(pass.stopped).toMatchObject({ kind: 'timeout' });
  });
});
