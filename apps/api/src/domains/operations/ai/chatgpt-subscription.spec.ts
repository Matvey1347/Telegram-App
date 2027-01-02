import { Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContextIdFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import type { AiExecutionRequest } from './ai-admission-request';
import { AiDeploymentConfig } from './ai-deployment-config.service';
import { AiGateway, fallbackOperationId } from './ai-gateway';
import { AiLocalConcurrency } from './ai-local-concurrency';
import { AiModelRegistry } from './ai-model-registry';
import { ChatgptLoginService, ChatgptLoginSessions, chatgptAccountHint, chatgptAccountKey, readDeviceCode } from './chatgpt-login.service';
import { ChatgptSubscriptionService } from './chatgpt-subscription.service';
import { leaseKeys, loginRefreshDue } from './chatgpt-subscription-slots';
import { codexHost, withCodexHome } from './codex-cli';
import * as codexCli from './codex-cli';
import { FairQueue } from './fair-queue';

const encryption = new TokenEncryptionService(
  new ConfigService({ BOT_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') }),
);
const claims = { email: 'person@example.com', 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } };
const AUTH = JSON.stringify({
  tokens: { account_id: 'account-1', refresh_token: 'refresh-secret', id_token: `a.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c` },
});
type Row = Record<string, any>;
/** Created just before midnight: the ledger accepts only today's ids. */
const ID = '2026-01-01:0f8fad5b-d9cb-469f-a165-70867728950e';
jest.mock('node:child_process', () => {
  const actual = jest.requireActual('node:child_process');
  // Switching users needs root, so the ordered user is only recorded here.
  return {
    ...actual,
    spawn: jest.fn((command, args, { uid: _uid, gid: _gid, ...options }) => actual.spawn(command, args, options)),
  };
});

function database(row: Row | null) {
  const matches = (where: any) =>
    row &&
    (where.accountKey === undefined || row.accountKey === where.accountKey) &&
    (where.secretIv === undefined || row.secretIv === where.secretIv);
  /** Accounts held right now, and every account ever taken. */
  const held = new Map<string, string>();
  const taken: string[] = [];
  return {
    row: () => row!,
    set: (data: Row) => (row = { ...row, ...data }),
    held, taken,
    $executeRaw: jest.fn((_sql: unknown, account: string, token: string) => {
      if (held.has(account)) return Promise.resolve(0);
      held.set(account, token);
      taken.push(account);
      return Promise.resolve(1);
    }),
    aiSubscriptionLease: {
      updateMany: jest.fn((_args: any) => Promise.resolve({ count: 0 })),
      deleteMany: jest.fn(({ where }: any) => {
        for (const [account, token] of held) if (token === where.token) held.delete(account);
        return Promise.resolve({});
      }),
    },
    aiProviderConnection: {
      findUnique: jest.fn(() => Promise.resolve(row && { ...row })),
      updateMany: jest.fn(({ where, data }: any) => {
        const ok = matches(where);
        if (ok) row = { ...row, ...data };
        return Promise.resolve({ count: ok ? 1 : 0 });
      }),
      upsert: jest.fn(({ create }: any) => {
        row = { id: 'connection', ...create };
        return Promise.resolve(row);
      }),
    },
  };
}
const connection = (extra: Row = {}): Row => {
  const secret = encryption.encrypt(AUTH);
  return {
    id: 'connection', enabled: true, lastError: null, limitedUntil: null, accountKey: 'account',
    useForText: true, useForImages: true, fallbackToApi: true,
    secretEncrypted: secret.encrypted, secretIv: secret.iv, secretAuthTag: secret.authTag, ...extra,
  };
};
const request = (extra: Partial<AiExecutionRequest> = {}): AiExecutionRequest => ({
  userId: 'user', workspaceId: 'ws', category: 'TELEGRAM_POSTING_TEXT', operationId: ID, mode: 'MANUAL',
  input: 'PROMPT-TEXT', instructions: 'SERVER-RULES', ...extra,
});

describe('ChatGPT subscription for posting', () => {
  const folder = mkdtempSync(join(tmpdir(), 'codex-fake-'));
  const binary = join(folder, 'codex');
  const report = join(folder, 'report.json');
  let cliPath = binary;
  const deployment = { codexCli: () => ({ binary: cliPath, searchPath: process.env.PATH }) } as never;
  /** Stands in for the CLI: records what it was given, then runs the scenario. */
  const cli = (scenario: string) => {
    writeFileSync(binary, `#!${process.execPath}
const fs = require('fs'), path = require('path');
const home = process.env.CODEX_HOME;
const say = (event) => console.log(JSON.stringify(event));
const input = process.argv.includes('exec') ? fs.readFileSync(0, 'utf8') : '';
fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({ args: process.argv.slice(2), env: process.env, input, home, files: fs.readdirSync(home) }));
const done = (text) => { say({ type: 'item.completed', item: { type: 'agent_message', text } }); say({ type: 'turn.completed', usage: { input_tokens: 1000, cached_input_tokens: 200, cache_write_input_tokens: 0, output_tokens: 100, reasoning_output_tokens: 0 } }); };
${scenario}`);
    chmodSync(binary, 0o755);
  };
  const seen = () => JSON.parse(readFileSync(report, 'utf8'));
  const registry = new AiModelRegistry();
  const run = async (row: Row, req: AiExecutionRequest) => {
    const prisma = database(row);
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(req))!;
    const outcome = await service.withTurn(route, req, (turn) =>
      service.execute(turn, req, { ...registry.category(req.category), modelId: 'model' }),
    );
    return { outcome, prisma, service, route };
  };
  const host = { ...codexHost };
  const chown = jest.fn().mockResolvedValue(undefined);
  beforeEach(() => {
    Object.assign(codexHost, { homes: join(folder, 'homes'), isolated: () => true, chown });
    chown.mockClear();
    cliPath = binary;
    process.env.SOME_SERVER_SECRET = 'server-secret';
    rmSync(report, { force: true });
  });
  afterAll(() => {
    Object.assign(codexHost, host);
    delete process.env.SOME_SERVER_SECRET;
    rmSync(folder, { recursive: true, force: true });
  });

  it('answers in the ordered shape, keeps the refreshed login and leaves nothing behind', async () => {
    cli(`fs.writeFileSync(path.join(home, 'auth.json'), '{"refreshed":true}'); done('{"reply":"ok"}');`);
    const { outcome, prisma } = await run(connection(), request());
    expect(outcome).toMatchObject({ result: { reply: 'ok' }, errorCategory: null, usage: { inputTokens: 1000, cachedInputTokens: 200, outputTokens: 100 } });
    const row = prisma.row();
    expect(encryption.decrypt({ encrypted: row.secretEncrypted, iv: row.secretIv, authTag: row.secretAuthTag })).toBe('{"refreshed":true}');
    expect(prisma.held.size).toBe(0);
    const { args, env, input, home, files } = seen();
    expect(input).toBe('PROMPT-TEXT');
    expect(args.join(' ')).not.toMatch(/PROMPT-TEXT|SERVER-RULES|refresh-secret/);
    expect(JSON.stringify(env)).not.toContain('server-secret');
    for (const feature of ['shell_tool', 'unified_exec', 'apps', 'browser_use', 'view_image', 'image_generation'])
      expect(args).toContain(feature);
    expect(args).toContain('model_reasoning_effort="low"');
    expect(files).toEqual(expect.arrayContaining(['auth.json', 'instructions.md', 'schema.json']));
    expect(existsSync(home)).toBe(false);
  });

  it('removes only its own stale run folders', async () => {
    const homes = codexHost.homes;
    const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
    for (const name of ['run-29999', 'keep-me']) {
      mkdirSync(join(homes, name), { recursive: true });
      utimesSync(join(homes, name), past, past);
    }
    cli(`done('{"reply":"ok"}');`);
    await run(connection(), request());
    expect(existsSync(join(homes, 'run-29999'))).toBe(false);
    expect(existsSync(join(homes, 'keep-me'))).toBe(true);
    rmSync(join(homes, 'keep-me'), { recursive: true, force: true });
  });

  it('gives the run and its login a user of their own', async () => {
    cli(`done('{"reply":"ok"}');`);
    const spawned = jest.mocked(spawn).mockClear();
    await run(connection(), request());
    const { home } = seen();
    const uid = Number(home.split('run-').pop());
    expect(uid).toBeGreaterThanOrEqual(20_000);
    expect(spawned.mock.calls[0][2]).toMatchObject({ uid, gid: uid });
    expect(chown).toHaveBeenCalledWith(home, uid, uid);
    expect(chown).toHaveBeenCalledWith(join(home, 'auth.json'), uid, uid);
  });

  it('refuses to run or sign in when the server cannot separate users', async () => {
    cli(`done('{"reply":"ok"}');`);
    codexHost.isolated = () => false;
    const spawned = jest.mocked(spawn).mockClear();
    const { outcome, prisma } = await run(connection(), request());
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_NOT_ISOLATED', generationStarted: false });
    expect(prisma.taken).toEqual([]);
    const work = jest.fn();
    await expect(withCodexHome(work)).rejects.toThrow('CODEX_ISOLATION_UNAVAILABLE');
    const login = new ChatgptLoginService(
      prisma as never, { require: jest.fn().mockResolvedValue({ workspaceId: 'ws' }) } as never, encryption, deployment, new ChatgptLoginSessions(),
    );
    await expect(login.start('user')).rejects.toThrow('AI_SUBSCRIPTION_ISOLATION_UNAVAILABLE');
    expect(work).not.toHaveBeenCalled();
    expect(spawned).not.toHaveBeenCalled();
  });

  it('refuses to run when the user could not be switched', async () => {
    cli(`done('{"reply":"ok"}');`);
    chown.mockRejectedValueOnce(new Error('EPERM'));
    const spawned = jest.mocked(spawn).mockClear();
    const { outcome } = await run(connection(), request());
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_UNAVAILABLE', generationStarted: false });
    expect(spawned).not.toHaveBeenCalled();
  });

  it('shares the developer user only for the local database outside production', () => {
    const resolve = (env: Record<string, string>) => {
      const values: Record<string, string> = { DATABASE_ENV: 'local', NODE_ENV: 'development', CODEX_LOCAL_HOME: '/tmp/codex-local', ...env };
      const getuid = jest.spyOn(process as { getuid: () => number }, 'getuid').mockReturnValue(1000);
      new AiDeploymentConfig({ get: (key: string) => values[key] } as never);
      getuid.mockRestore();
      return codexHost.localHome;
    };
    expect([resolve({}), resolve({ DATABASE_ENV: 'production' }), resolve({ NODE_ENV: 'production' }), resolve({ CODEX_LOCAL_HOME: '' }),
      resolve({ RAILWAY_ENVIRONMENT_NAME: 'production' })])
      .toEqual(['/tmp/codex-local', null, null, null, null]);
  });

  it('requires root on a real server', () => {
    const getuid = jest.spyOn(process, 'getuid');
    expect([0, 1000].map((uid) => { getuid.mockReturnValue(uid); return host.isolated(); })).toEqual([true, false]);
    getuid.mockRestore();
  });

  it('returns the drawn picture in the ordered size', async () => {
    const png = await sharp({ create: { width: 125, height: 188, channels: 3, background: 'red' } }).png().toBuffer();
    cli(`const dir = path.join(home, 'generated_images', 'thread'); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'exec-1.png'), Buffer.from('${png.toString('base64')}', 'base64')); done('DONE');`);
    const { outcome } = await run(connection(), request({ category: 'TELEGRAM_POSTING_IMAGE', postingImageSize: '1024x1536' }));
    const image = outcome.result as { imageBase64: string };
    await expect(sharp(Buffer.from(image.imageBase64, 'base64')).metadata()).resolves.toMatchObject({ format: 'jpeg', width: 1024, height: 1536 });
    expect(seen().args).not.toContain('image_generation');
  });

  it('reports a finished run without a picture as a failure', async () => {
    cli(`done('I cannot draw this');`);
    const { outcome } = await run(connection(), request({ category: 'TELEGRAM_POSTING_IMAGE' }));
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_OUTPUT_INVALID', generationStarted: true });
    expect(outcome.result).toBeUndefined();
  });

  it('pauses the subscription at the plan limit without starting it again', async () => {
    cli(`say({ type: 'turn.failed', error: { message: "You've hit your usage limit. private details" } }); process.exit(1);`);
    const { outcome, prisma, service, route } = await run(connection(), request());
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_LIMIT', generationStarted: false });
    expect(JSON.stringify([outcome, prisma.row()])).not.toContain('private details');
    rmSync(report);
    const reason = await service.withTurn(route, request(), (turn) => Promise.resolve(turn));
    expect(reason).toEqual({ ready: false, reason: 'SUBSCRIPTION_LIMIT' });
    expect(existsSync(report)).toBe(false);
  });

  it('marks an ended login and a missing CLI', async () => {
    cli(`say({ type: 'error', message: 'Your access token could not be refreshed. Please log out and sign in again.' }); process.exit(1);`);
    const ended = await run(connection(), request());
    expect(ended.outcome.errorCategory).toBe('SUBSCRIPTION_AUTH');
    expect(ended.prisma.row().lastError).toBe('LOGIN_EXPIRED');
    cliPath = join(folder, 'missing');
    const missing = await run(connection(), request());
    expect(missing.outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_UNAVAILABLE', generationStarted: false });
    expect(missing.prisma.row().lastError).toBeNull();
  });

  it('stops the whole CLI when the caller gives up', async () => {
    cli(`setInterval(() => undefined, 1000);`);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 300);
    const { outcome } = await run(connection(), request({ signal: abort.signal }));
    expect(outcome).toMatchObject({ errorCategory: 'ABORTED', generationStarted: false });
    expect(existsSync(seen().home)).toBe(false);
  });

  it('does not touch a login replaced during the run and still frees the account', async () => {
    cli(`fs.writeFileSync(path.join(home, 'auth.json'), '{"refreshed":true}'); done('{"reply":"ok"}');`);
    const prisma = database(connection());
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    await service.withTurn(route, request(), (turn) => {
      prisma.set({ secretIv: 'new-login', secretEncrypted: 'new' });
      return service.execute(turn, request(), { ...registry.category('TELEGRAM_POSTING_TEXT'), modelId: 'model' });
    });
    expect(prisma.row()).toMatchObject({ secretIv: 'new-login', secretEncrypted: 'new' });
    expect(prisma.held.size).toBe(0);
  });

  it('keeps the used account held while its workspace signs in to another one', async () => {
    const prisma = database(connection());
    const service = () => new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service().route(request()))!;
    await service().withTurn(route, request(), async () => {
      prisma.set({ accountKey: 'account-2', secretIv: 'new-login' });
      expect([...prisma.held.keys()]).toEqual(['account']);
      // Another API process still cannot start a second run on the first account.
      await expect(prisma.$executeRaw(null, 'account', 'other-token')).resolves.toBe(0);
    });
    expect(prisma.held.size).toBe(0);
  });

  it('takes the new account when the sign-in changed while the request waited', async () => {
    const prisma = database(connection());
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    prisma.set({ accountKey: 'account-2' });
    const during = await service.withTurn(route, request(), (turn) =>
      Promise.resolve({ ready: turn.ready, held: [...prisma.held.keys()] }));
    expect(during).toEqual({ ready: true, held: ['account-2'] });
    expect(prisma.taken).toEqual(['account', 'account-2']);
    expect(prisma.held.size).toBe(0);
  });

  it('never shares a run folder and its user between two API processes', async () => {
    const homes = await new Promise<string[]>((resolve) => {
      const open: string[] = [];
      let release!: () => void;
      const both = new Promise<void>((done) => { release = done; });
      const other = jest.requireActual<typeof import('./codex-cli')>('./codex-cli');
      jest.spyOn(crypto, 'randomInt')
        .mockReturnValueOnce(20_001 as never)
        .mockReturnValueOnce(20_001 as never)
        .mockReturnValueOnce(20_002 as never);
      const hold = (home: string) => {
        open.push(home);
        if (open.length === 2) release();
        return both;
      };
      void Promise.all([other.withCodexHome(hold), other.withCodexHome(hold)]).then(() => resolve(open));
    });
    expect(homes.map((home) => home.split('/').pop()).sort()).toEqual(['run-20001', 'run-20002']);
    expect(homes.some((home) => existsSync(home))).toBe(false);
  });

  it('starts the CLI inside the dispatch fence and not at all when the fence refuses', async () => {
    cli(`done('{"reply":"ok"}');`);
    const prisma = database(connection());
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    const config = { ...registry.category('TELEGRAM_POSTING_TEXT'), modelId: 'model' };
    const spawned = jest.mocked(spawn).mockClear();
    let duringFence = -1;
    await service.withTurn(route, request(), (turn) => service.execute(turn, request(), config, (send) => {
      const before = spawned.mock.calls.length;
      const pending = send();
      duringFence = spawned.mock.calls.length - before;
      return pending;
    }));
    expect(duringFence).toBe(1);
    const refused = await service.withTurn(route, request(), (turn) => service.execute(turn, request(), config, () => Promise.resolve(null)));
    expect(refused).toMatchObject({ errorCategory: 'PROVIDER_NOT_DISPATCHED', generationStarted: false });
    expect(spawned).toHaveBeenCalledTimes(1);
  });

  it('shares the slots of one ChatGPT account across workspaces and leaves the queue when the run is stopped', async () => {
    const prisma = database(connection({ accountKey: 'account' }));
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = { connectionId: 'connection', account: 'account', fallbackToApi: true };
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    let running = 0;
    const first = Promise.all(Array.from({ length: 6 }, () => service.withTurn(route, request(), () => { running++; return done; })));
    await new Promise((resolve) => setTimeout(resolve, 20));
    jest.useFakeTimers();
    const heartbeat = jest.fn().mockRejectedValue(new Error('stopped'));
    const work = jest.fn();
    const second = expect(service.withTurn({ ...route, connectionId: 'other' }, request({ heartbeat }), work)).rejects.toThrow('stopped');
    await jest.advanceTimersByTimeAsync(60_000);
    await second;
    expect(work).not.toHaveBeenCalled();
    expect(running).toBe(6);
    expect(new Set(prisma.taken).size).toBe(6);
    expect(prisma.taken.every((key) => key.length <= 64)).toBe(true);
    jest.useRealTimers();
    finish();
    await first;
    expect(heartbeat).toHaveBeenCalledTimes(1);
  });

  it('stops a request that waits for an account held by another process, and says so on shutdown', async () => {
    const prisma = database(connection());
    for (const key of leaseKeys('account')) prisma.held.set(key, 'other-process');
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    jest.useFakeTimers();
    const work = jest.fn();
    const stopped = expect(service.withTurn(route, request({ heartbeat: () => Promise.reject(new Error('stopped')) }), work)).rejects.toThrow('stopped');
    await jest.advanceTimersByTimeAsync(63_000);
    await stopped;
    expect(work).not.toHaveBeenCalled();
    // ABORTED is the one failure that never continues on the paid API.
    const closing = expect(service.withTurn(route, request(), (turn) => Promise.resolve(turn))).resolves.toEqual({ ready: false, reason: 'ABORTED' });
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(3_000);
    await closing;
    jest.useRealTimers();
  });

  it('runs in parallel when an old login has a valid access token and a turn did not renew it', async () => {
    const jwt = `a.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.c`;
    const secret = encryption.encrypt(JSON.stringify({ last_refresh: '2020-01-01T00:00:00Z', tokens: { account_id: 'account-1', access_token: jwt } }));
    const prisma = database(connection({ secretEncrypted: secret.encrypted, secretIv: secret.iv, secretAuthTag: secret.authTag }));
    const services = [0, 1].map(() => new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry));
    const route = (await services[0].route(request()))!;
    await services[0].withTurn(route, request(), () => Promise.resolve());
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    const sizes: number[] = [];
    const runs = services.map((service) => service.withTurn(route, request(), () => {
      sizes.push(prisma.held.size);
      return done;
    }));
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(sizes).toHaveLength(2);
      expect(prisma.held.size).toBe(2);
      expect(new Set(prisma.held.values()).size).toBe(2);
    } finally {
      finish();
      await Promise.all(runs);
    }
  }, 10_000);

  it('lets a login that is about to be renewed run only in the first slot', async () => {
    const jwt = `a.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url')}.c`;
    const auth = JSON.stringify({ tokens: { account_id: 'account-1', access_token: jwt } });
    expect(loginRefreshDue(auth)).toBe(true);
    expect(loginRefreshDue(AUTH)).toBe(false);
    expect(loginRefreshDue(JSON.stringify({ last_refresh: '2020-01-01T00:00:00Z', tokens: { access_token: 'invalid' } }))).toBe(true);
    const secret = encryption.encrypt(auth);
    const prisma = database(connection({ secretEncrypted: secret.encrypted, secretIv: secret.iv, secretAuthTag: secret.authTag }));
    const services = [0, 1, 2].map(() => new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry));
    const route = (await services[0].route(request()))!;
    const open: Array<() => void> = [];
    const runs = services.map((service) => service.withTurn(route, request(), () =>
      new Promise<void>((resolve) => { open.push(resolve); })));
    for (let done = 0; done < 3; done++) {
      while (open.length <= done) await new Promise((resolve) => setTimeout(resolve, 100));
      expect(open).toHaveLength(done + 1);
      expect(new Set(prisma.held.keys())).toEqual(new Set(leaseKeys('account')));
      expect(new Set(prisma.held.values()).size).toBe(1);
      open[done]();
    }
    await Promise.all(runs);
    expect(prisma.held.size).toBe(0);
  }, 20_000);

  it('searches pictures on the web through the subscription and keeps only usable addresses', async () => {
    cli(`say({ type: 'item.completed', item: { type: 'web_search', action: { type: 'search' } } });
    say({ type: 'item.completed', item: { type: 'web_search', action: { type: 'search' } } });
    done(JSON.stringify({ images: [
      { pageUrl: 'https://example.com/a', imageUrl: 'https://cdn.example.com/a.jpg' },
      { pageUrl: 'http://example.com/b', imageUrl: 'https://cdn.example.com/b.jpg' },
    ] }));`);
    const { outcome } = await run(connection(), request({ category: 'TELEGRAM_POSTING_REVIEW', postingImageSearch: {} }));
    expect(outcome).toMatchObject({
      errorCategory: null, webSearchCalls: 2,
      result: { images: [{ url: 'https://cdn.example.com/a.jpg', sourceId: 'example.com', sourceType: 'image-search' }] },
    });
    expect(seen().args).toContain('web_search="live"');
  });

  it('refuses picture addresses given without a search', async () => {
    cli(`done(JSON.stringify({ images: [{ pageUrl: 'https://example.com/a', imageUrl: 'https://cdn.example.com/a.jpg' }] }));`);
    const { outcome } = await run(connection(), request({ category: 'TELEGRAM_POSTING_REVIEW', postingImageSearch: {} }));
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_OUTPUT_INVALID', webSearchCalls: 0 });
    expect(outcome.result).toBeUndefined();
  });

  it('searches for clients on the web through the subscription', async () => {
    cli(`say({ type: 'item.completed', item: { type: 'web_search', action: { type: 'search' } } }); done('{"reply":"{}"}');`);
    const { outcome } = await run(connection(), request({ category: 'AGENT_CLIENT_SEARCH' }));
    expect(outcome).toMatchObject({ errorCategory: null, webSearchCalls: 1, result: { reply: '{}' } });
    expect(seen().args).toContain('web_search="live"');
    expect(seen().args).toContain('model_reasoning_effort="medium"');
  });

  it('refuses clients named without a search', async () => {
    cli(`done('{"reply":"{}"}');`);
    const { outcome } = await run(connection(), request({ category: 'AGENT_CLIENT_SEARCH' }));
    expect(outcome).toMatchObject({ errorCategory: 'SUBSCRIPTION_OUTPUT_INVALID', webSearchCalls: 0 });
    expect(outcome.result).toBeUndefined();
  });

  it('renews a login only when no other run of the account is working', async () => {
    const jwt = `a.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 })).toString('base64url')}.c`;
    const secret = encryption.encrypt(JSON.stringify({ tokens: { account_id: 'account-1', access_token: jwt } }));
    const prisma = database(connection({ secretEncrypted: secret.encrypted, secretIv: secret.iv, secretAuthTag: secret.authTag }));
    prisma.held.set(leaseKeys('account')[3], 'run-started-before');
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    const work = jest.fn(() => Promise.resolve());
    const renewal = service.withTurn(route, request(), work);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(work).not.toHaveBeenCalled();
    prisma.held.delete(leaseKeys('account')[3]);
    await renewal;
    // Slots taken before the wait were prolonged, so a long wait cannot lose them.
    const [{ where, data }] = prisma.aiSubscriptionLease.updateMany.mock.calls.at(-1) as any;
    expect(where.token).toEqual(expect.any(String));
    expect(data.until.getTime()).toBeGreaterThan(Date.now() + 200_000);
    expect(work).toHaveBeenCalledTimes(1);
    expect(prisma.held.size).toBe(0);
  }, 20_000);

  it('keeps the limit pause when a parallel run has renewed the login', async () => {
    cli(`say({ type: 'error', message: 'You have reached your usage limit' }); process.exit(1);`);
    const prisma = database(connection());
    const service = new ChatgptSubscriptionService(prisma as never, encryption, deployment, registry);
    const route = (await service.route(request()))!;
    const config = { ...registry.category('TELEGRAM_POSTING_TEXT'), modelId: 'model' };
    await service.withTurn(route, request(), (turn) => {
      prisma.set({ secretIv: 'renewed-meanwhile' });
      return service.execute(turn, request(), config);
    });
    expect(prisma.row().limitedUntil).toBeInstanceOf(Date);
  });

  it('takes only the posting work it is allowed to', async () => {
    const route = (row: Row | null, extra: Partial<AiExecutionRequest> = {}) =>
      new ChatgptSubscriptionService(database(row) as never, encryption, deployment, registry).route(request(extra));
    await expect(route(null)).resolves.toBeNull();
    await expect(route(connection({ enabled: false }))).resolves.toBeNull();
    await expect(route(connection({ useForText: false }))).resolves.toBeNull();
    await expect(route(connection({ useForText: false }), { category: 'TELEGRAM_POSTING_IMAGE' })).resolves.not.toBeNull();
    await expect(route(connection(), { category: 'LEAD_QUALIFICATION' })).resolves.toBeNull();
    await expect(route(connection(), { category: 'TELEGRAM_POSTING_REVIEW', postingImageSearch: {} })).resolves.not.toBeNull();
  });

  describe('when the subscription cannot do the work', () => {
    const today = new Date().toISOString().slice(0, 10);
    const TODAY = `${today}${ID.slice(10)}`;
    const gateway = (fallbackToApi: boolean, stored: string[] = []) => {
      const failed = { usage: null, generationStarted: false, errorCategory: 'SUBSCRIPTION_LIMIT', providerModel: null, providerRequestId: null };
      const provider = { execute: jest.fn().mockResolvedValue({ ...failed, errorCategory: null, result: { reply: 'api' } }) };
      const admit = jest.fn((req: AiExecutionRequest, _configured: boolean, subscription?: unknown) => Promise.resolve({
        replayed: false, config: {},
        operation: { id: req.operationId, operationId: req.operationId, provider: subscription ? 'chatgpt' : 'openai', status: 'FAILED', deadlineAt: new Date(), createdAt: new Date(), reservedCost: { toFixed: () => '0' } },
      }));
      const service = {
        route: jest.fn().mockResolvedValue({ connectionId: 'connection', fallbackToApi }),
        withTurn: (_route: unknown, _request: unknown, work: (turn: unknown) => unknown) => work({ ready: false }),
        execute: jest.fn().mockResolvedValue(failed),
      };
      return {
        admit, provider, service,
        gateway: new AiGateway(
          { require: jest.fn().mockResolvedValue({ workspaceId: 'ws' }) } as never,
          { admit, existingId: (_ws: string, ids: string[]) => Promise.resolve(ids.find((id) => stored.includes(id)) ?? null) } as never, new AiLocalConcurrency(), provider as never,
          { settle: (operation: unknown) => Promise.resolve(operation), readKeptResult: () => Promise.resolve(undefined) } as never,
          { resolve: jest.fn().mockResolvedValue({ key: 'server', connection: null }) } as never,
          service as never,
        ),
      };
    };
    it('continues on the API as a separate operation', async () => {
      const h = gateway(true);
      const outcome = await h.gateway.execute(request({ operationId: TODAY }));
      expect(outcome).toMatchObject({ result: { reply: 'api' }, operation: { provider: 'openai' } });
      expect(h.admit).toHaveBeenCalledTimes(2);
      expect(outcome.operation.operationId.slice(11)).toBe(fallbackOperationId(ID).slice(11));
      expect(outcome.operation.operationId).toMatch(/^\d{4}-\d{2}-\d{2}:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });
    it('stops without touching the API when the owner chose so', async () => {
      const h = gateway(false);
      await expect(h.gateway.execute(request())).resolves.toMatchObject({ operation: { provider: 'chatgpt', operationId: ID } });
      expect(h.provider.execute).not.toHaveBeenCalled();
    });
    it('never pays for a client search: no fallback and no API without a subscription', async () => {
      const h = gateway(true);
      const search = request({ category: 'AGENT_CLIENT_SEARCH' });
      await expect(h.gateway.execute(search)).resolves.toMatchObject({ operation: { provider: 'chatgpt', operationId: ID } });
      h.service.route.mockResolvedValue(null);
      await expect(h.gateway.execute(search)).rejects.toThrow('AI_SUBSCRIPTION_REQUIRED');
      expect(h.admit).toHaveBeenCalledTimes(1);
      expect(h.provider.execute).not.toHaveBeenCalled();
    });
    it('finds the operations of a request repeated after midnight instead of running it again', async () => {
      const nextDay = (id: string) => `2026-01-02${id.slice(10)}`;
      // The attempt ended before midnight, its API operation started after it.
      const h = gateway(true, [ID, nextDay(fallbackOperationId(ID))]);
      await h.gateway.execute(request());
      expect(h.admit.mock.calls.map(([{ operationId }]) => operationId)).toEqual([ID, nextDay(fallbackOperationId(ID))]);
    });
    it('gives today\'s id to a request that waited past midnight', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T23:59:50Z'), doNotFake: ['setImmediate', 'nextTick'] });
      try {
        const h = gateway(false);
        h.service.withTurn = (_route, _request, work) => {
          jest.setSystemTime(new Date('2026-01-02T00:05:00Z'));
          return work({ ready: false });
        };
        await h.gateway.execute(request());
        expect(h.admit.mock.calls[0][0].operationId).toBe(`2026-01-02${ID.slice(10)}`);
      } finally {
        jest.useRealTimers();
      }
    });
    it('sends nothing to the API when the run was stopped during the failed attempt', async () => {
      const h = gateway(true);
      const stopped = new Error('stopped');
      const heartbeat = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValue(stopped);
      await expect(h.gateway.execute(request({ operationId: TODAY, heartbeat }))).rejects.toBe(stopped);
      expect(h.service.execute).toHaveBeenCalledTimes(1);
      expect(h.provider.execute).not.toHaveBeenCalled();
    });
    it('does not fall back when the generation itself was stopped', async () => {
      const h = gateway(true);
      const stopped = new Error('stopped');
      await expect(h.gateway.execute(request(), () => Promise.reject(stopped))).rejects.toBe(stopped);
      expect(h.provider.execute).not.toHaveBeenCalled();
    });
  });

  it('signs in with a one-time code and shows only a masked account', async () => {
    cli(`fs.writeFileSync(path.join(home, 'auth.json'), ${JSON.stringify(AUTH)});
console.log('Open \\u001b[94mhttps://auth.openai.com/codex/device\\u001b[0m and enter \\u001b[94mABCD-12345\\u001b[0m'); setTimeout(() => process.exit(0), 200);`);
    const prisma = database(null);
    const login = new ChatgptLoginService(
      prisma as never,
      { require: jest.fn().mockResolvedValue({ workspaceId: 'ws' }) } as never,
      encryption,
      deployment,
      new ChatgptLoginSessions(),
    );
    await expect(login.start('user')).resolves.toMatchObject({ status: 'WAITING', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
    for (let i = 0; i < 50 && (await login.status('user')).status === 'WAITING'; i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    await expect(login.status('user')).resolves.toEqual({ status: 'CONNECTED', url: null, code: null, expiresAt: null });
    expect(prisma.row()).toMatchObject({ kind: 'CHATGPT', accountKey: chatgptAccountKey(AUTH), hint: 'pe…@example.com · plus' });
    expect(JSON.stringify(prisma.row())).not.toContain('refresh-secret');
  });

  it('remembers the shown code in the next HTTP request, cancels it there and on shutdown', async () => {
    cli(`console.log('https://auth.openai.com/codex/device ABCD-12345'); setInterval(() => undefined, 1000);`);
    const module = await Test.createTestingModule({
      providers: [
        ChatgptLoginSessions, ChatgptLoginService, ChatgptSubscriptionService,
        { provide: PrismaService, useValue: database(null) },
        { provide: TokenEncryptionService, useValue: encryption },
        { provide: AiDeploymentConfig, useValue: deployment },
        { provide: AiModelRegistry, useValue: registry },
        // Request scoped as in the application: it makes the sign-in service a new object for every request.
        { provide: WorkspaceAuthorizationService, scope: Scope.REQUEST, useFactory: () => ({ require: () => Promise.resolve({ workspaceId: 'ws' }) }) },
      ],
    }).compile();
    const httpRequest = () => module.resolve(ChatgptLoginService, ContextIdFactory.create());
    expect(await httpRequest()).not.toBe(await httpRequest());
    // The queue of an account lives in this service, so it must stay one for the process.
    expect(module.get(ChatgptSubscriptionService)).toBe(module.get(ChatgptSubscriptionService));

    await expect((await httpRequest()).start('user')).resolves.toMatchObject({ status: 'WAITING', code: 'ABCD-12345' });
    await expect((await httpRequest()).status('user')).resolves.toMatchObject({ status: 'WAITING', code: 'ABCD-12345' });
    const spawned = jest.mocked(spawn).mock.calls.length;
    await expect((await httpRequest()).start('user')).resolves.toMatchObject({ code: 'ABCD-12345' });
    expect(spawn).toHaveBeenCalledTimes(spawned);
    const { home } = seen();
    await expect((await httpRequest()).cancel('user')).resolves.toMatchObject({ status: 'NONE' });
    expect(existsSync(home)).toBe(false);

    await (await httpRequest()).start('user');
    const second = seen().home;
    await module.close();
    expect(existsSync(second)).toBe(false);
  });

  describe('starting while another sign-in ends', () => {
    const signIn = (sessions: ChatgptLoginSessions, require = jest.fn().mockResolvedValue({ workspaceId: 'ws' })) => {
      cli(`console.log('https://auth.openai.com/codex/device ABCD-12345'); setInterval(() => undefined, 1000);`);
      return new ChatgptLoginService(database(null) as never, { require } as never, encryption, deployment, sessions);
    };
    let sessions: ChatgptLoginSessions;
    beforeEach(() => (sessions = new ChatgptLoginSessions()));
    // A sign-in left running by a failed test would keep the test process alive.
    afterEach(() => sessions.onModuleDestroy());
    it('gives a new code instead of the one being cancelled', async () => {
      const login = signIn(sessions);
      const spawned = () => jest.mocked(spawn).mock.calls.length;
      await login.start('user');
      const before = spawned();
      const old = sessions.get('ws')!;
      const cancelling = login.cancel('user');
      const starting = login.start('user');
      await cancelling;
      await expect(starting).resolves.toMatchObject({ status: 'WAITING' });
      expect(spawned()).toBe(before + 1);
      expect(sessions.get('ws')).not.toBe(old);
    });
    it('starts nothing when the shutdown began during the access check', async () => {
      let allow!: (access: { workspaceId: string }) => void;
      const login = signIn(sessions, jest.fn(() => new Promise((resolve) => (allow = resolve))));
      const before = jest.mocked(spawn).mock.calls.length;
      const starting = login.start('user');
      await sessions.onModuleDestroy();
      allow({ workspaceId: 'ws' });
      await expect(starting).rejects.toThrow('AI_SUBSCRIPTION_LOGIN_UNAVAILABLE');
      expect(spawn).toHaveBeenCalledTimes(before);
      expect(sessions.size).toBe(0);
    });
  });

  describe('cancelling at the last moment', () => {
    const signIn = (prisma: ReturnType<typeof database>) => {
      cli(`fs.writeFileSync(path.join(home, 'auth.json'), ${JSON.stringify(AUTH)});
console.log('https://auth.openai.com/codex/device ABCD-12345'); setTimeout(() => process.exit(0), 200);`);
      return new ChatgptLoginService(
        prisma as never,
        { require: jest.fn().mockResolvedValue({ workspaceId: 'ws' }) } as never,
        encryption, deployment, new ChatgptLoginSessions(),
      );
    };
    it('saves nothing when cancelled while the finished login is read', async () => {
      const prisma = database(null);
      const login = signIn(prisma);
      let cancelled!: Promise<unknown>;
      const reading = new Promise<void>((resolve) => {
        const read = jest.spyOn(codexCli, 'readCodexAuth').mockImplementation(async () => {
          read.mockRestore();
          cancelled = login.cancel('user');
          resolve();
          await new Promise((next) => setTimeout(next, 20));
          return AUTH;
        });
      });
      await login.start('user');
      await reading;
      await expect(cancelled).resolves.toMatchObject({ status: 'NONE' });
      expect(prisma.aiProviderConnection.upsert).not.toHaveBeenCalled();
    });
    it('answers CONNECTED when the login was already being saved', async () => {
      const prisma = database(null);
      const login = signIn(prisma);
      let cancelled!: Promise<unknown>;
      const saving = new Promise<void>((resolve) => {
        prisma.aiProviderConnection.upsert.mockImplementation(async () => {
          cancelled = login.cancel('user');
          resolve();
          await new Promise((next) => setTimeout(next, 20));
          return {};
        });
      });
      await login.start('user');
      await saving;
      await expect(cancelled).resolves.toMatchObject({ status: 'CONNECTED', code: null });
    });
  });

  it('ignores foreign addresses and files that are not a ChatGPT login', () => {
    expect(readDeviceCode('https://evil.example/codex ABCD-12345')).toBeNull();
    expect(chatgptAccountHint('{"OPENAI_API_KEY":"sk-x"}')).toBeNull();
  });
});

describe('FairQueue', () => {
  it('runs one job at a time and lets batches take turns', async () => {
    const queue = new FairQueue();
    const order: string[] = [];
    let active = 0;
    const job = async (group: string) => {
      const release = (await queue.acquire(group, 1000))!;
      expect(++active).toBe(1);
      order.push(group);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      release();
    };
    await Promise.all([job('a'), job('a'), job('a'), job('b'), job('b')]);
    expect(order).toEqual(['a', 'b', 'a', 'b', 'a']);
    expect(queue.idle).toBe(true);
  });
  it('gives up after the wait limit', async () => {
    const queue = new FairQueue();
    const release = (await queue.acquire('a', 1000))!;
    await expect(queue.acquire('b', 5)).resolves.toBeNull();
    release();
    expect(queue.idle).toBe(true);
  });
});
