#!/usr/bin/env node
// Local-only progress viewer. The existing watcher owns snapshot collection.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";
import { buildSite, LOCAL_SITE_DIR, LOCAL_SNAP_DIR } from "./snapshot.mjs";
import { STATE_DIR } from "./usage-collect.mjs";
import { readPublication } from "./progress.mjs";
import { publicationNote } from "./digest-html.mjs";

export function createLocalServer({ siteDir = LOCAL_SITE_DIR, snapDir = LOCAL_SNAP_DIR, stateDir = STATE_DIR } = {}) {
  mkdirSync(snapDir, { recursive: true });
  buildSite({ snapDir, out: siteDir });
  const clients = new Set();
  let timer;
  const watcher = watch(snapDir, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        buildSite({ snapDir, out: siteDir });
        for (const client of clients) client.write("data: changed\n\n");
      } catch (error) { console.error(`local site: ${error.message}`); }
    }, 500);
  });
  const server = createServer((req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "")) { res.writeHead(403).end(); return; }
    if (req.url === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(": connected\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    const path = req.url === "/" ? "index.html" : req.url?.slice(1);
    if (!/^(index\.html|manifest\.webmanifest|data\/[\w.-]+\.json|brand\/[\w.-]+\.(png|svg))$/.test(path ?? "")) { res.writeHead(404).end(); return; }
    try {
      let body = readFileSync(join(siteDir, path));
      if (path === "index.html") {
        let publication = {};
        try { publication = readPublication(stateDir); } catch { /* Missing or incomplete local state. */ }
        const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
        const reasons = ["pending", "daily-cap", "vercel-limit", "deploy-failed"];
        const safe = { publishedAt: date(publication.publishedAt), ...(publication.pending && { pending: { at: date(publication.pending.at), reason: reasons.includes(publication.pending.reason) ? publication.pending.reason : "pending" } }) };
        const note = publicationNote(safe, new Date());
        body = Buffer.from(body.toString().replace('id="stamp"></div>', `id="stamp"></div><div class="muted small">${note}</div>`).replace("Последний опубликованный снимок", "Последний локальный снимок").replace("Данные обновляются после публикации сайта.", "Данные обновляются из локальной истории.").replace("<!-- local-executor-fallback -->", `<div class="card"><h2>Задачи в работе</h2><p class="muted small">Статусы из выбранного снимка.</p><a href="#status-overview-in_progress" class="small">Задачи в работе по снимку ›</a></div>`).replace("</body>", `<script>
const events = new EventSource('/events');
events.onmessage = () => { const select = document.querySelector('#snap'); sessionStorage.setItem('progress-snapshot', select.value === select.options[0]?.value ? '' : select.value); location.reload(); };
</script></body>`));
      }
      res.writeHead(200, { "Content-Type": path.endsWith(".html") ? "text/html; charset=utf-8" : path.endsWith(".webmanifest") ? "application/manifest+json" : path.endsWith(".json") ? "application/json" : path.endsWith(".svg") ? "image/svg+xml" : "image/png", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  const close = server.close.bind(server);
  server.close = (callback) => {
    watcher.close();
    clearTimeout(timer);
    for (const client of clients) client.end();
    clients.clear();
    return close(callback);
  };
  return server;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const port = Number(process.env.NEXELOQ_PROGRESS_PORT ?? 4177);
  const server = createLocalServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`Local progress: http://127.0.0.1:${server.address().port}`);
    const child = spawn(process.execPath, [new URL("./progress.mjs", import.meta.url).pathname, "watch", "--no-deploy"], { stdio: "inherit" });
    const stop = () => { child.kill(); server.close(); };
    process.on("SIGINT", stop); process.on("SIGTERM", stop);
    child.on("exit", () => server.close());
  });
}
