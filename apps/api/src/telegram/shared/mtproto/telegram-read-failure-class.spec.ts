import { telegramReadFailureClass } from './telegram-read-failure-class';

describe('telegramReadFailureClass', () => {
  const rpc = (errorMessage: string, message = `400: ${errorMessage}`) =>
    Object.assign(new Error(message), { errorMessage });

  it.each([
    [rpc('CHANNEL_INVALID'), 'RPC_CHANNEL_INVALID'],
    [rpc('CHANNEL_PRIVATE'), 'RPC_CHANNEL_PRIVATE'],
    [rpc('INVITE_HASH_EXPIRED'), 'RPC_INVITE_HASH_EXPIRED'],
    [rpc('AUTH_KEY_UNREGISTERED'), 'SESSION_REVOKED'],
    [rpc('FLOOD_WAIT_42'), 'FLOOD_WAIT'],
    [
      new Error(
        'Could not resolve the Telegram channel for this connected account.',
      ),
      'CHANNEL_UNRESOLVED',
    ],
    [
      new Error('The selected Telegram account no longer has posting rights.'),
      'POSTING_RIGHTS_MISSING',
    ],
    [
      new Error('The pinned Telegram account no longer has deletion rights.'),
      'DELETION_RIGHTS_MISSING',
    ],
    [
      new Error('Telegram scheduled-history lookup timed out after 10000ms'),
      'TIMEOUT',
    ],
    [
      new TypeError('Cannot read properties of undefined'),
      'UNCLASSIFIED_TypeError',
    ],
    ['plain string', 'UNCLASSIFIED'],
    [null, 'UNCLASSIFIED'],
  ])('classifies %p as %s', (error, expected) => {
    expect(telegramReadFailureClass(error)).toBe(expected);
  });

  it('never returns exception text, even for a code-shaped secret', () => {
    const secret = '1BVtsOKABu5private-session-material==';
    const classes = [
      telegramReadFailureClass(new Error(`decrypt failed for ${secret}`)),
      telegramReadFailureClass(rpc(`bad code ${secret}`, secret)),
      telegramReadFailureClass({ errorMessage: secret, message: secret }),
    ];
    expect(classes).toEqual([
      'UNCLASSIFIED_Error',
      'UNCLASSIFIED_Error',
      'UNCLASSIFIED',
    ]);
    expect(classes.join(' ')).not.toContain('private-session');
  });
});
