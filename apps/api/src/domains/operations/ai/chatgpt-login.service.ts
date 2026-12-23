import {
  Injectable,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { AiSubscriptionLogin } from '@telegram-system/shared';
import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { AiDeploymentConfig } from './ai-deployment-config.service';
import { aiRecord } from './ai-pricing';
import { CODEX_LOGIN_STORE, codexHost, readCodexAuth, spawnCodex, withCodexHome } from './codex-cli';

const LOGIN_MS = 15 * 60_000;
const CODE_WAIT_MS = 20_000;
/** `done` settles after the CLI is gone, its folder is removed and the login is saved or dropped. */
type Login = AiSubscriptionLogin & { cancelled: boolean; cancel: () => void; done: Promise<void> };
const publicLogin = ({ status, url, code, expiresAt }: AiSubscriptionLogin): AiSubscriptionLogin =>
  status === 'WAITING'
    ? { status, url, code, expiresAt }
    : { status, url: null, code: null, expiresAt: null };

/** Waiting sign-ins of the whole process. Authorization makes ChatgptLoginService a new object for every
 * HTTP request, so the state must live outside it: the code is given by one request and read by the next. */
@Injectable()
export class ChatgptLoginSessions extends Map<string, Login> implements OnModuleDestroy {
  /** Includes sign-ins already replaced or cancelled, whose folders may still be there. */
  private readonly running = new Set<Login>();
  closing = false;
  constructor() {
    super();
  }
  track(login: Login) {
    this.running.add(login);
    void login.done.then(() => this.running.delete(login));
  }
  async onModuleDestroy() {
    this.closing = true;
    const running = [...this.running];
    for (const login of running) login.cancel();
    await Promise.all(running.map((login) => login.done));
  }
}

/** Signs a workspace in to ChatGPT with a one-time code entered on OpenAI's own page. Nexeloq never
 * sees the password. The waiting state lives in memory: a restart only means starting again. */
@Injectable()
export class ChatgptLoginService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly encryption: TokenEncryptionService,
    private readonly deployment: AiDeploymentConfig,
    private readonly logins: ChatgptLoginSessions,
  ) {}

  async status(userId: string): Promise<AiSubscriptionLogin> {
    const login = this.logins.get(await this.workspace(userId));
    return login
      ? publicLogin(login)
      : { status: 'NONE', url: null, code: null, expiresAt: null };
  }

  async cancel(userId: string): Promise<AiSubscriptionLogin> {
    const workspaceId = await this.workspace(userId);
    const login = this.logins.get(workspaceId);
    if (login) {
      const waiting = login.status === 'WAITING';
      login.cancel();
      await login.done;
      // The login was already being saved: the workspace is connected, so do not answer that it is not.
      if (waiting && login.status === 'CONNECTED') return publicLogin(login);
      if (this.logins.get(workspaceId) === login) this.logins.delete(workspaceId);
    }
    return this.status(userId);
  }

  async start(userId: string): Promise<AiSubscriptionLogin> {
    const workspaceId = await this.workspace(userId);
    if (!codexHost.isolated()) throw new ServiceUnavailableException('AI_SUBSCRIPTION_ISOLATION_UNAVAILABLE');
    // Checked after the last await: from here to `track` nothing can let a shutdown pass by unnoticed.
    if (this.logins.closing) throw new ServiceUnavailableException('AI_SUBSCRIPTION_LOGIN_UNAVAILABLE');
    const current = this.logins.get(workspaceId);
    if (current?.status === 'WAITING' && current.code && !current.cancelled) return publicLogin(current);
    current?.cancel();
    let kill = () => undefined as void;
    const login: Login = {
      status: 'WAITING',
      url: null,
      code: null,
      expiresAt: new Date(Date.now() + LOGIN_MS).toISOString(),
      cancelled: false,
      cancel: () => {
        login.cancelled = true;
        kill();
      },
      done: Promise.resolve(),
    };
    this.logins.set(workspaceId, login);
    await new Promise<void>((shown) => {
      const codeTimer = setTimeout(shown, CODE_WAIT_MS);
      login.done = withCodexHome(async (home) => {
        if (login.cancelled) return;
        const { child, kill: stop } = spawnCodex(this.deployment.codexCli(), home, ['login', '--device-auth', ...CODEX_LOGIN_STORE]);
        kill = stop;
        const timer = setTimeout(() => {
          login.status = 'EXPIRED';
          stop();
        }, LOGIN_MS);
        let output = '';
        const read = (chunk: string) => {
          output = (output + chunk).slice(-8000);
          const found = readDeviceCode(output);
          if (!found) return;
          Object.assign(login, found);
          shown();
        };
        child.stdout.setEncoding('utf8').on('data', read);
        child.stderr.setEncoding('utf8').on('data', read);
        child.stdin.end();
        const code = await new Promise<number | null>((resolve) => {
          child.on('error', () => resolve(null));
          child.on('close', resolve);
        });
        clearTimeout(timer);
        stop();
        if (login.cancelled || login.status === 'EXPIRED') return;
        const auth = code === 0 ? await readCodexAuth(home) : null;
        const hint = auth && chatgptAccountHint(auth);
        // Cancelled while the file was read. Nothing may be awaited between this check and the save.
        if (login.cancelled) return;
        if (!auth || !hint) {
          login.status = 'FAILED';
          return;
        }
        await this.save(workspaceId, auth, hint);
        login.status = 'CONNECTED';
      })
        .catch(() => {
          login.status = 'FAILED';
        })
        .finally(() => {
          clearTimeout(codeTimer);
          shown();
        });
      this.logins.track(login);
    });
    if (login.status === 'WAITING' && !login.code) login.cancel();
    if (login.status !== 'CONNECTED' && !login.code) {
      if (this.logins.get(workspaceId) === login) this.logins.delete(workspaceId);
      throw new ServiceUnavailableException('AI_SUBSCRIPTION_LOGIN_UNAVAILABLE');
    }
    return publicLogin(login);
  }

  private async save(workspaceId: string, auth: string, hint: string) {
    const secret = this.encryption.encrypt(auth);
    const data = {
      secretEncrypted: secret.encrypted,
      secretIv: secret.iv,
      secretAuthTag: secret.authTag,
      hint,
      enabled: true,
      lastError: null,
      limitedUntil: null,
      lastCheckedAt: new Date(),
      accountKey: chatgptAccountKey(auth),
    };
    await this.prisma.aiProviderConnection.upsert({
      where: { workspaceId_kind: { workspaceId, kind: 'CHATGPT' } },
      create: { workspaceId, kind: 'CHATGPT', ...data },
      update: data,
    });
  }

  private async workspace(userId: string) {
    return (await this.authorization.require(userId, 'operations.manageAi')).workspaceId;
  }
}

/** Only OpenAI's own sign-in address is ever shown to the user. */
export function readDeviceCode(output: string) {
  const text = stripVTControlCharacters(output);
  const url = /https:\/\/auth\.openai\.com\/[\w/-]+/.exec(text)?.[0];
  const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/.exec(text)?.[0];
  return url && code ? { url, code } : null;
}

/** Null for a login without an account id: it is then serialized by its own row. */
export function chatgptAccountKey(auth: string) {
  const account = aiRecord(aiRecord(JSON.parse(auth) as unknown).tokens).account_id;
  return typeof account === 'string' && account
    ? createHash('sha256').update(account).digest('hex')
    : null;
}

/** "ma…@gmail.com · plus". Null when the file is not a ChatGPT login. */
export function chatgptAccountHint(auth: string): string | null {
  try {
    const file = aiRecord(JSON.parse(auth) as unknown);
    const tokens = aiRecord(file.tokens);
    if (typeof tokens.refresh_token !== 'string' || typeof tokens.id_token !== 'string') return null;
    const claims = aiRecord(
      JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString('utf8')) as unknown,
    );
    const plan = aiRecord(claims['https://api.openai.com/auth']).chatgpt_plan_type;
    const [name, domain] = typeof claims.email === 'string' ? claims.email.split('@') : [];
    return [
      name && domain ? `${name.slice(0, 2)}…@${domain}` : 'ChatGPT',
      ...(typeof plan === 'string' ? [plan] : []),
    ].join(' · ').slice(0, 100);
  } catch {
    return null;
  }
}
