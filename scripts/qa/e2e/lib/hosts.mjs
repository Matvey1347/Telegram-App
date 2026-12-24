/** Local host processes of the browser suites (owner flows, design comparison). */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

// A foreign server on our ports would receive the scenarios' registrations.
export function assertFree(port) {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', () => fail(new Error(`Port ${port} is in use; stop the other server first.`)));
    probe.listen(port, () => probe.close(() => done()));
  });
}

export function createHosts() {
  const children = [];
  const stop = () => children.forEach((child) => child.kill('SIGTERM'));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop(); process.exit(130); });

  function start(name, command, args, options) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let tail = '';
    child.exited = false;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { tail = (tail + chunk).slice(-4000); });
    child.on('exit', (code) => { child.exited = true; if (code) console.error(`[${name}] exited ${code}\n${tail}`); });
    children.push(child);
    return child;
  }

  async function waitFor(url, label) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (children.some((child) => child.exited)) throw new Error(`${label} host exited before becoming ready`);
      try { if ((await fetch(url)).status < 500) return; } catch { /* not up yet */ }
      await new Promise((done) => setTimeout(done, 1000));
    }
    throw new Error(`${label} did not become ready`);
  }

  return { start, stop, waitFor };
}
