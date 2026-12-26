---
id: 9990
title: "Экономия: проверить долю координации за 7 дней после 2027-01-01"
project: nexeloq
stage: 1
status: queued
order: 0
depends: [9874, 10000]
links: "#9874, #10000, PR #2358, PR #2392"
origin: coordinator
estimate: 1
---
Замер, не разработка: сработали ли меры из #9874. Диспетчер требует передачу от раздутых координаторов (PR #2358), порог
считается от старта сессии (PR #2392, с 2026-12-25 16:50:53 UTC), затем старт считается после списка инструментов, потолок 200k (#10000). Код в этой задаче не менять.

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
const since = "2026-12-26T06:00:00", from = Date.parse(`${since}Z`);
const rows = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", `${homedir()}/.t3/userdata/statev2.sqlite`,
  `SELECT thread_id AS thread, created_at AS at, substr(json_extract(payload_json, "$.text"), 1, 70) AS text FROM orchestration_v2_projection_messages WHERE role = "user" AND created_at > "${since}" AND json_extract(payload_json, "$.text") LIKE "Передача от диспетчера: контекст%"`], { encoding: "utf8" }) || "[]");
console.log("требования:", rows);
const owner = h.activeSessions(), told = new Set(rows.map((r) => r.thread));
const spend = [...u.claudeSessions(`${homedir()}/.claude/projects`, from), ...u.codexSessions(`${homedir()}/.codex/sessions`, from).spend];
for (const s of spend) if (s.latestContext !== false && owner.has(s.session) && s.context > 1e5 && s.context <= c.contextLimit(s.start) && u.classifyCwd(s.cwd, { prompt: s.prompt }).role === "coordination")
  console.log("в зоне:", owner.get(s.session), "старт", s.start, "сейчас", s.context, "порог", c.contextLimit(s.start), told.has(owner.get(s.session)) ? "ТРЕБОВАНИЕ БЫЛО" : "требования не было");
'
```

Команда проверена 2026-12-25 с началом 15:40 UTC: нашла все четыре требования, отправленные до 16:50 UTC. Начало 2026-12-26
06:00 UTC взято с запасом: раньше диспетчер мог работать со старыми порогами (152k и ниже), это не баг. Если #10000 влита или
диспетчер перезапущен позже, поставить время перезапуска здесь и в проверке 3.

Годится, если есть хотя бы один тред «в зоне», у всех таких «требования не было», а в каждом требовании первое число не
меньше второго и второе не равно 100k (100k допустимо только при неизвестном старте). Тред, который прошёл зону и вырос выше
порога, требование получает законно.

Проверка 3, сравнение до и после #10000: жёсткие пороги против нового старта. Идёт несколько минут.

```bash
~/.config/nexeloq-agents/heavy.sh node --input-type=module -e '
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
const [u, p] = await Promise.all(["usage-collect", "progress"].map((f) => import(`${process.cwd()}/tools/agents/${f}.mjs`)));
const tasks = p.loadMainTasks(), taskIds = new Set(tasks.map((t) => t.id)), prToTask = u.prMap(tasks);
const at = process.argv.slice(1).map((d) => Date.parse(d));
const since = (t) => {
  const sum = { coordination: 0, dev: 0 };
  for (const s of [...u.claudeSessions(`${homedir()}/.claude/projects`, t), ...u.codexSessions(`${homedir()}/.codex/sessions`, t, { recentSince: t }).spend]) {
    const { task, role } = u.classifyCwd(s.cwd, { prToTask, taskIds, prompt: s.prompt });
    if (task !== null || role !== "other") sum[task === null && role === "coordination" ? "coordination" : "dev"] += s.recentUsd;
  }
  return sum;
};
const asked = JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", `${homedir()}/.t3/userdata/statev2.sqlite`,
  `SELECT created_at AS at FROM orchestration_v2_projection_messages WHERE role = "user" AND json_extract(payload_json, "$.text") LIKE "Передача от диспетчера: контекст%"`], { encoding: "utf8" }) || "[]").map((r) => Date.parse(r.at));
const sums = at.map(since);
for (let i = 0; i + 1 < at.length; i++) {
  const c = sums[i].coordination - sums[i + 1].coordination, d = sums[i].dev - sums[i + 1].dev, days = (at[i + 1] - at[i]) / 864e5;
  const n = asked.filter((t) => t >= at[i] && t < at[i + 1]).length;
  console.log(`${new Date(at[i]).toISOString().slice(0, 16)} - ${new Date(at[i + 1]).toISOString().slice(0, 16)}: координация $${c.toFixed(0)} (${Math.round((100 * c) / d)}% от разработки), $${(c / days).toFixed(0)} в сутки; переездов по требованию ${n}, ${(n / days).toFixed(1)} в сутки`);
}
' 2026-12-24T12:00Z 2026-12-25T15:48Z 2026-12-25T21:35Z 2026-12-26T06:00Z 2027-01-01T00:00Z
```

База, снята 2026-12-25 той же командой:

| Период, UTC | Порог | Координация | Переезды по требованию |
|---|---|---|---|
| 24.12 12:00 – 25.12 15:48 | не принуждали | $450, 49% от разработки, $388 в сутки | 0 |
| 25.12 15:48 – 21:35 | 100k, затем старт + 100k | $36, 18%, $151 в сутки | 9 (37 в сутки) |

Периоды неравны (второй — 6 часов вечера, с 20:54 диспетчер ничего не запускал из-за нагрузки), поэтому из таблицы не следует, что жёсткий порог
дешевле. Цена одного запроса координации на Opus 5.6 за те же периоды: $0,0902 и $0,0757, замер и оговорки в #10000; данных за вечер мало.

Итог:
- обе проверки прошли и доля не выше 25%: `status: done`;
- обе прошли, доля от 25% до 51%: `status: done` и новая карточка на следующий срез (`node tools/agents/progress.mjs cost --create`
  после закрытия этой);
- доля 51% и выше: меры не помогли или более поздний старт съел экономию; записать числа, закрыть и завести следующий срез;
- тред в зоне получил требование: баг, отдельная карточка со ссылкой на PR #2392.
