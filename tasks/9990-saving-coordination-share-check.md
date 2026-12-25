---
id: 9990
title: "Экономия: проверить долю координации за 7 дней после 2027-01-01"
project: nexeloq
stage: 1
status: queued
order: 0
depends: [9874]
links: "#9874, PR #2358, PR #2392"
origin: coordinator
estimate: 1
---
Замер, не разработка: сработали ли меры из #9874. Диспетчер требует передачу от раздутых координаторов (PR #2358), порог
считается от старта сессии (PR #2392, работает с 2026-12-25 16:50:53 UTC). Код в этой задаче не менять.

**Раньше 2027-01-01 00:00 UTC не запускать**, в том числе вручную, хотя задача с пометкой «Экономия».
Удержание: ключ `build:9990` = 2026-12-31 23:00 UTC в `~/.config/nexeloq-agents/dispatch-state.json`; `plan` в `dispatch.mjs`
добавляет к нему час паузы. Снимается само, руками ничего делать не нужно. Если файл состояния потерян и задача запустилась
раньше срока: ничего не мерить, вернуть ключ (под `dispatch.lock`) и закончить ход.

База 2026-12-25: 51% за 7 дней ($1010 из $1983), порог 25%.

Проверка 1, доля. В checkout со свежим `main`:

```bash
node tools/agents/progress.mjs cost
```

Нужна строка «За 7 дней»: доля ниже 51%. Записать сюда проценты и обе суммы.

Проверка 2, зона между 100k и новым порогом: тред в ней не получает требование передачи.

```bash
node --input-type=module -e '
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
const [u, c, h] = await Promise.all(["usage-collect", "coordinator-context", "coordinator-handoff"].map((f) => import(`${process.cwd()}/tools/agents/${f}.mjs`)));
const since = "2026-12-25T16:50:53", from = Date.parse(`${since}Z`);
const rows = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", `${homedir()}/.t3/userdata/statev2.sqlite`,
  `SELECT thread_id AS thread, created_at AS at, substr(json_extract(payload_json, "$.text"), 1, 70) AS text FROM orchestration_v2_projection_messages WHERE role = "user" AND created_at > "${since}" AND json_extract(payload_json, "$.text") LIKE "Передача от диспетчера: контекст%"`], { encoding: "utf8" }) || "[]");
console.log("требования после перезапуска:", rows);
const owner = h.activeSessions(), told = new Set(rows.map((r) => r.thread));
const spend = [...u.claudeSessions(`${homedir()}/.claude/projects`, from), ...u.codexSessions(`${homedir()}/.codex/sessions`, from).spend];
for (const s of spend) if (s.latestContext !== false && owner.has(s.session) && s.context > 1e5 && s.context <= c.contextLimit(s.start) && u.classifyCwd(s.cwd, { prompt: s.prompt }).role === "coordination")
  console.log("в зоне:", owner.get(s.session), "старт", s.start, "сейчас", s.context, "порог", c.contextLimit(s.start), told.has(owner.get(s.session)) ? "ТРЕБОВАНИЕ БЫЛО" : "требования не было");
'
```

Команда проверена 2026-12-25 с началом 15:40 UTC: нашла все четыре требования, отправленные до перезапуска.

Годится, если есть хотя бы один тред «в зоне», у всех таких «требования не было», а в каждом требовании первое число не
меньше второго и второе не равно 100k (100k допустимо только при неизвестном старте). Тред, который прошёл зону и вырос выше
порога, требование получает законно.

Итог:
- обе проверки прошли и доля не выше 25%: `status: done`;
- обе прошли, доля от 25% до 51%: `status: done` и новая карточка на следующий срез (`node tools/agents/progress.mjs cost --create`
  после закрытия этой);
- доля 51% и выше: меры не помогли или ослабленный порог съел экономию; записать числа, закрыть и завести следующий срез;
- тред в зоне получил требование: баг, отдельная карточка со ссылкой на PR #2392.
