import { isSenderRefusal } from './telegram-sender-refusal';

describe('isSenderRefusal', () => {
  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden: bot was kicked from the channel chat'],
    [403, 'Forbidden: bot is not a member of the channel chat'],
    [403, 'Forbidden: bot is not a participant of the channel'],
    [400, 'Bad Request: not enough rights to send text messages to the chat'],
    [400, 'Bad Request: have no rights to send a message'],
    [400, 'Bad Request: need administrator rights in the channel chat'],
    [400, 'Bad Request: CHAT_WRITE_FORBIDDEN'],
    [400, 'Bad Request: chat not found'],
  ])('treats %s "%s" as a sender refusal', (errorCode, message) => {
    expect(isSenderRefusal({ errorCode, message })).toBe(true);
  });

  it.each([
    [400, 'Bad Request: message is too long'],
    [400, "Bad Request: can't parse entities: unsupported start tag"],
    [400, 'Bad Request: wrong file identifier/HTTP URL specified'],
    [400, 'Bad Request: failed to get HTTP URL content'],
    [403, 'Forbidden'],
    [403, undefined],
    [500, 'Internal Server Error'],
    [429, 'Too Many Requests: retry after 5'],
  ])('keeps %s "%s" as a content refusal', (errorCode, message) => {
    expect(isSenderRefusal({ errorCode, message })).toBe(false);
  });

  it('never treats an unrecognised or missing code as a sender refusal', () => {
    expect(isSenderRefusal({})).toBe(false);
    expect(isSenderRefusal({ message: 'bot was kicked' })).toBe(false);
  });
});
