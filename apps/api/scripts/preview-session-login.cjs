const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { spawn } = require('node:child_process');

async function loginAndCopy({
  client,
  prompt,
  copy,
  apiId,
  apiHash,
  workspaces,
}) {
  if (
    !/^\d+$/.test(apiId) ||
    !/^[a-f\d]{32}$/i.test(apiHash) ||
    !/^[a-z\d_-]+(?:,[a-z\d_-]+)*$/i.test(workspaces)
  )
    throw new Error('Invalid configuration');
  let session;
  try {
    await client.start({
      phoneNumber: () => prompt('Телефон: '),
      phoneCode: () => prompt('Код Telegram: '),
      password: () => prompt('Пароль 2FA: '),
      onError: () => {
        throw new Error('Telegram login failed');
      },
    });
    session = client.session.save();
    if (!session || !/^[a-z\d+/_=-]+$/i.test(session))
      throw new Error('Invalid session');
  } finally {
    // Never hand the key to another process until this transport has stopped.
    await client.destroy();
  }
  await copy(
    `TELEGRAM_INVITE_PREVIEW_API_ID=${apiId}\nTELEGRAM_INVITE_PREVIEW_API_HASH=${apiHash}\nTELEGRAM_INVITE_PREVIEW_SESSION=${session}\nTELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS=${workspaces}\n`,
  );
}

function promptInTerminal() {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error('Interactive terminal required');
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stderr.write(chunk);
      done();
    },
  });
  const terminal = readline.createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  return {
    ask: (label) =>
      new Promise((resolve) => {
        process.stderr.write(label);
        muted = true;
        terminal.question('', (answer) => {
          muted = false;
          process.stderr.write('\n');
          resolve(answer.trim());
        });
      }),
    close: () => terminal.close(),
  };
}

function copyToClipboard(value) {
  return new Promise((resolve, reject) => {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => reject(new Error('Clipboard unavailable')));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error('Clipboard unavailable')),
    );
    child.stdin.on('error', () => reject(new Error('Clipboard unavailable')));
    child.stdin.end(value);
  });
}

async function main() {
  const dotenv = require('dotenv');
  const { TelegramClient } = require('telegram');
  const { StringSession } = require('telegram/sessions');
  const { Logger, LogLevel } = require('telegram/extensions/Logger');
  const file =
    process.env.TELEGRAM_PREVIEW_ENV_FILE ||
    path.resolve(process.cwd(), '.env');
  const env = dotenv.parse(fs.readFileSync(file));
  const apiId = env.TELEGRAM_API_ID || '';
  const apiHash = env.TELEGRAM_API_HASH || '';
  const workspaces = (process.env.TELEGRAM_INVITE_PREVIEW_WORKSPACE_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .join(',');
  const terminal = promptInTerminal();
  try {
    const client = new TelegramClient(
      new StringSession(''),
      Number(apiId),
      apiHash,
      { baseLogger: new Logger(LogLevel.NONE), autoReconnect: false },
    );
    await loginAndCopy({
      client,
      prompt: terminal.ask,
      copy: copyToClipboard,
      apiId,
      apiHash,
      workspaces,
    });
  } finally {
    terminal.close();
  }
}

if (require.main === module)
  main().catch(() => {
    process.stderr.write('Не удалось создать сессию предпросмотра.\n');
    process.exitCode = 1;
  });
module.exports = { loginAndCopy };
