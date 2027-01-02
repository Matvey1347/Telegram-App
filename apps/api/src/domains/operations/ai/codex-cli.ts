import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import {
  chmod,
  chown,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { aiRecord } from './ai-pricing';
import type { AiProviderDispatch } from './ai-provider';

/** Runs get their own numeric user, so one workspace's process cannot reach another's folder.
 * Free of system users and inside the 16-bit range that containers always map. */
const RUN_UIDS = [20_000, 60_000] as const;
const homeUids = new Map<string, number>();
const MAX_OUTPUT = 2 * 1024 * 1024;
const MAX_IMAGE = 25 * 1024 * 1024;
const STALE_HOME_MS = 60 * 60_000;
/** The model gets no shell, files, network tools or integrations: only its answer, or one picture. */
const DISABLED = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'multi_agent', 'browser_use',
  'computer_use', 'in_app_browser', 'shell_snapshot', 'view_image',
];
export const CODEX_LOGIN_STORE = ['-c', 'cli_auth_credentials_store="file"'];

export type CodexBinary = { binary: string; searchPath: string };
export type CodexFailure = 'LIMIT' | 'AUTH' | 'TIMEOUT' | 'ABORTED' | 'UNAVAILABLE' | 'FAILED';
export type CodexRequest = {
  cli: CodexBinary;
  auth: string;
  model: string;
  prompt: string;
  instructions: string;
  /** Text answer in this shape; without it the run draws a picture. */
  jsonSchema?: unknown;
  image?: Buffer;
  /** The model may search the web; it still gets no other tool. */
  webSearch?: boolean;
  /** Low unless given: posts need no long thinking, a search for clients gives up too early with it. */
  effort?: 'medium';
  timeoutMs: number;
  signal?: AbortSignal;
};
export type CodexOutcome = {
  /** Present when the CLI refreshed the login during the run. */
  refreshedAuth: string | null;
  failure: CodexFailure | null;
  /** The model started working, so the subscription limit may have been used. */
  started: boolean;
  usage: unknown;
  text: string | null;
  /** Web searches the run completed. */
  searches: number;
  picture: Buffer | null;
};

const isRoot = () => process.getuid?.() === 0;
/** What isolation needs from the machine. Only root can give every run its own user. */
let homesOverride: string | null = null;
export const codexHost = {
  /** Set by AiDeploymentConfig on a developer's machine only: it has one owner and no root, so runs share that user. */
  localHome: null as string | null,
  get homes(): string {
    return homesOverride ?? this.localHome ?? '/var/lib/nexeloq-codex';
  },
  set homes(path: string) {
    homesOverride = path;
  },
  isolated: () => isRoot() || codexHost.localHome !== null,
  chown: (path: string, uid: number, gid: number) =>
    codexHost.localHome ? Promise.resolve() : chown(path, uid, gid),
};

/** A private folder and user for one CLI run. It holds the login, so it is always removed afterwards.
 * Without a separate user another workspace's run could read that login, so nothing starts. */
export async function withCodexHome<T>(work: (home: string) => Promise<T>): Promise<T> {
  if (!codexHost.isolated()) throw new Error('CODEX_ISOLATION_UNAVAILABLE');
  const root = codexHost.homes;
  await mkdir(root, { recursive: true, mode: 0o711 });
  await sweep(root);
  const { home, uid } = await reserveHome(root);
  try {
    await chmod(home, 0o700);
    await codexHost.chown(home, uid, uid);
    homeUids.set(home, uid);
    return await work(home);
  } finally {
    homeUids.delete(home);
    await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}

/** The folder name is the user id, so the file system itself keeps two API processes from sharing one. */
async function reserveHome(root: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const uid = randomInt(...RUN_UIDS);
    const home = join(root, `run-${uid}`);
    try {
      await mkdir(home, { mode: 0o700 });
      return { home, uid };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('CODEX_HOME_UNAVAILABLE');
}

/** Folders left by a killed process. */
async function sweep(root: string) {
  for (const name of await readdir(root)) {
    // The folder is configurable on a developer's machine: only our own run folders may be removed.
    if (!/^run-\d+$/.test(name)) continue;
    const path = join(root, name);
    const info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > STALE_HOME_MS)
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function writeCodexFile(home: string, name: string, data: string | Buffer) {
  const path = join(home, name);
  await writeFile(path, data, { mode: 0o600 });
  const uid = runUid(home);
  await codexHost.chown(path, uid, uid);
  return path;
}
function runUid(home: string) {
  const uid = homeUids.get(home);
  if (uid === undefined) throw new Error('CODEX_ISOLATION_UNAVAILABLE');
  return uid;
}
export const readCodexAuth = (home: string) =>
  readFile(join(home, 'auth.json'), 'utf8').catch(() => null);

/** Starts the CLI at once, as an unprivileged user with an empty environment: no server secret reaches it. */
export function spawnCodex(cli: CodexBinary, home: string, args: string[]) {
  const uid = runUid(home);
  const child = spawn(cli.binary, args, {
    cwd: home,
    detached: true,
    stdio: 'pipe',
    env: {
      PATH: cli.searchPath,
      HOME: home,
      CODEX_HOME: home,
      TMPDIR: home,
      LANG: 'C.UTF-8',
    } as unknown as NodeJS.ProcessEnv,
    ...(codexHost.localHome ? {} : { uid, gid: uid }),
  });
  child.stdin.on('error', () => undefined);
  return {
    child,
    /** The npm launcher starts the real binary, so the whole process group must go. */
    kill: () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    },
  };
}

/** Null when `dispatch` did not let the prepared run start. */
export async function runCodex(
  request: CodexRequest,
  dispatch: AiProviderDispatch = (send) => send(),
): Promise<CodexOutcome | null> {
  return withCodexHome(async (home) => {
    await writeCodexFile(home, 'auth.json', request.auth);
    const instructions = await writeCodexFile(home, 'instructions.md', request.instructions);
    const schema = request.jsonSchema === undefined
      ? null
      : await writeCodexFile(home, 'schema.json', JSON.stringify(request.jsonSchema));
    const image = request.image
      ? await writeCodexFile(home, 'reference.jpg', request.image)
      : null;
    const disabled = schema ? [...DISABLED, 'image_generation'] : DISABLED;
    // Everything is ready before the fence, so the process starts while the fence still holds.
    const run = await dispatch(() => execute(home, [
      'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config',
      '--sandbox', 'read-only',
      ...disabled.flatMap((feature) => ['--disable', feature]),
      ...CODEX_LOGIN_STORE,
      '-c', `web_search="${request.webSearch ? 'live' : 'disabled'}"`,
      '-c', 'approval_policy="never"',
      '-c', `model_reasoning_effort="${request.effort ?? 'low'}"`,
      '-c', 'project_doc_max_bytes=0',
      '-c', `model_instructions_file=${JSON.stringify(instructions)}`,
      ...(schema ? ['--output-schema', schema] : []),
      ...(image ? ['-i', image] : []),
      '-m', request.model,
      '-',
    ], request));
    if (!run) return null;
    const auth = await readCodexAuth(home);
    return {
      ...readCodexEvents(run.stdout, run.stderr),
      ...(run.failure ? { failure: run.failure } : {}),
      picture: schema ? null : await readPicture(home),
      refreshedAuth: auth && auth !== request.auth ? auth : null,
    };
  });
}

function execute(home: string, args: string[], request: CodexRequest) {
  return new Promise<{ stdout: string; stderr: string; failure: CodexFailure | null }>((resolve) => {
    if (request.signal?.aborted)
      return resolve({ stdout: '', stderr: '', failure: 'ABORTED' });
    const { child, kill } = spawnCodex(request.cli, home, args);
    let failure: CodexFailure | null = null;
    let stdout = '';
    let stderr = '';
    const stop = (reason: CodexFailure) => {
      failure ??= reason;
      kill();
    };
    const abort = () => stop('ABORTED');
    const timer = setTimeout(() => stop('TIMEOUT'), request.timeoutMs);
    request.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT) stop('FAILED');
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    child.on('error', () => {
      failure ??= 'UNAVAILABLE';
    });
    child.on('close', () => {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', abort);
      kill();
      resolve({ stdout, stderr, failure });
    });
    child.stdin.end(request.prompt);
  });
}

/** Provider messages are only classified here; they are never stored, logged or shown. */
export function readCodexEvents(stdout: string, stderr = '') {
  let started = false;
  let completed = false;
  let usage: unknown = null;
  let text: string | null = null;
  let searches = 0;
  const errors: string[] = [];
  for (const line of stdout.split('\n')) {
    let event: Record<string, unknown>;
    try {
      event = aiRecord(JSON.parse(line) as unknown);
    } catch {
      continue;
    }
    const item = aiRecord(event.item);
    if (event.type === 'item.started' || event.type === 'item.completed') started = true;
    if (event.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string')
      text = item.text;
    if (event.type === 'item.completed' && item.type === 'web_search' && aiRecord(item.action).type === 'search')
      searches++;
    if (event.type === 'turn.completed') {
      completed = started = true;
      usage = event.usage;
    }
    for (const message of [event.message, aiRecord(event.error).message])
      if (typeof message === 'string') errors.push(message);
  }
  if (/not logged in/i.test(stderr)) errors.push('not logged in');
  const problem = errors.join('\n');
  const failure: CodexFailure | null = completed
    ? null
    : /usage limit|rate limit|limit reached|quota|out of credits/i.test(problem)
      ? 'LIMIT'
      : /log ?out and sign in|sign(?:ing)? in again|not logged in|unauthorized|refresh token/i.test(problem)
        ? 'AUTH'
        : 'FAILED';
  return { started, usage, text, searches, failure };
}

async function readPicture(home: string): Promise<Buffer | null> {
  const root = join(home, 'generated_images');
  const files: Array<{ path: string; at: number }> = [];
  for (const folder of await readdir(root).catch(() => [] as string[]))
    for (const name of await readdir(join(root, folder)).catch(() => [] as string[])) {
      const path = join(root, folder, name);
      const info = await lstat(path);
      if (info.isFile() && /\.(?:png|jpe?g|webp)$/i.test(name) && info.size <= MAX_IMAGE)
        files.push({ path, at: info.mtimeMs });
    }
  const last = files.sort((a, b) => b.at - a.at)[0];
  return last ? readFile(last.path) : null;
}
