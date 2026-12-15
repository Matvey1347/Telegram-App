import { AppController } from './app.controller';

describe('AppController health check', () => {
  it('returns process health without Prisma or another injected dependency', () => {
    const response = new AppController().health();

    expect(response).toMatchObject({
      status: 'ok',
      service: 'telegram-system-api',
    });
    expect(new Date(response.timestamp).toString()).not.toBe('Invalid Date');
  });

  it('reports the deployed commit so production acceptance can confirm the version', () => {
    const previous = process.env.RAILWAY_GIT_COMMIT_SHA;
    try {
      process.env.RAILWAY_GIT_COMMIT_SHA = 'abc1234def';
      expect(new AppController().health().version).toBe('abc1234def');
      delete process.env.RAILWAY_GIT_COMMIT_SHA;
      expect(new AppController().health().version).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.RAILWAY_GIT_COMMIT_SHA;
      else process.env.RAILWAY_GIT_COMMIT_SHA = previous;
    }
  });
});
