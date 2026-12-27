// A single pass only starts one preview merge. Failed conflicts are retried when
// either the PR head or the preview head changes, so they cannot starve the queue.
export async function autoPreview({ issues, pulls, refs, files, add, comment, failures = {}, previewHead = '' }) {
  const open = new Map(pulls.map((p) => [p.number, p]));
  const migrations = [];
  const candidates = [];
  for (const issue of issues.filter((i) => i.state === 'open' && !i.pull_request)) {
    const marker = /^<!-- pr: *(.*?) *-->/m.exec(issue.body ?? '')?.[1] ?? '';
    for (const n of [...new Set((marker.match(/\d+/g) ?? []).map(Number))]) {
      const pr = open.get(n);
      if (!pr || refs.some((r) => r.kind === 'pr' && r.number === n && !r.conflict)) continue;
      if ((await files(n)).some((f) => /(^|\/)prisma\/migrations\//.test(f))) migrations.push({ issue: issue.number, pr: n });
      else candidates.push({ issue: issue.number, pr });
    }
  }
  for (const { issue, pr } of candidates) {
    const key = `${pr.sha ?? ''}:${previewHead}`;
    if (failures[pr.number] === key) continue;
    const result = await add(pr.number);
    if (result.conflicts) {
      await comment(issue, pr.number, result.conflicts);
      failures[pr.number] = key;
    }
    return { migrations, attempted: pr.number };
  }
  return { migrations };
}

// Keep one comment per PR, updating it when the conflicting files change.
export async function reportConflict(gh, issue, pr, files) {
  const marker = `<!-- preview-conflict:${pr} -->`;
  const body = `PR #${pr} не добавлен на localhost: конфликт в файлах ${files.map((f) => `\`${f}\``).join(', ')}. Превью не изменено.\n\n${marker}`;
  const existing = (await gh.all(`/issues/${issue}/comments`)).find((c) => c.body?.includes(marker));
  if (!existing) await gh.call(`/issues/${issue}/comments`, { method: 'POST', body: { body } });
  else if (existing.body !== body) await gh.call(`/issues/comments/${existing.id}`, { method: 'PATCH', body: { body } });
}
