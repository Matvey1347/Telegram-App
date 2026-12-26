const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'lead-agent-plan', name: 'AI > Agents: a plain list, and nothing starts before the owner agrees',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, channels: [channel] }) {
    const agent = (agentKey) => ({ workspaceId, agentKey });
    await db.telegramAiPostingSettings.create({ data: { workspaceId, telegramChannelId: channel.id, configuration: {}, autopilotEnabled: true, autopilotNextRunAt: new Date(Date.now() + 864e5) } });
    // Far in the future: the scheduler of the stack must not start anything by itself.
    await db.agentState.createMany({ data: ['lead', 'content'].map((key) => ({ ...agent(key), enabled: true, nextRunAt: new Date(Date.now() + 6048e5) })) });
    await db.agentRun.create({ data: { ...agent('lead'), trigger: 'SCHEDULE', status: 'SUCCEEDED', title: 'Отчёт за неделю', completedAt: new Date(), reportedAt: new Date(), report: { kind: 'WEEKLY', summary: 'Требует внимания: 1. Просмотры упали.', sections: [{ title: 'Выводы', items: ['Канал собирает меньше просмотров.'] }] } } });
    const line = (title, over = {}) => ({ ...agent('lead'), kind: 'DECISION', title, reason: 'Они ждут больше суток', evidence: ['Ждут ответа: 47'], ...over });
    await db.agentPlanItem.createMany({ data: [
      line('Агент публикаций: разобраться с каналом', { reason: 'Просмотры упали', evidence: ['Просмотров меньше на 37%'], command: { type: 'RUN', agentKey: 'content', agentName: 'Агент публикаций', subjectKey: channel.id, subjectTitle: channel.title } }),
      line('Ответить клиентам'),
      line('Вечерние посты дадут больше просмотров', { kind: 'THEORY', reason: 'Как проверить: две недели\nСработало, если: просмотры выросли' }),
    ] });
    const runs = () => db.agentRun.count({ where: agent('content') });
    const status = async (title) => (await db.agentPlanItem.findFirst({ where: { workspaceId, title } })).status;

    await page.goto(`${ORIGIN}/ai/agents`);
    const autopilots = page.getByRole('list', { name: 'Каналы на автопилоте' });
    await autopilots.getByRole('link', { name: new RegExp(channel.title) }).waitFor({ timeout: 60000 });
    await page.getByRole('list', { name: 'Ждёт вашего решения' }).getByText('Ответить клиентам', { exact: true }).waitFor();
    assert.equal(await runs(), 0, 'an agent started without the owner');

    await page.getByRole('button', { name: 'Согласен: Ответить клиентам' }).click();
    await page.getByRole('list', { name: 'Согласовано, в работе' }).getByText('Ответить клиентам', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^Не нужно: Вечерние посты/ }).click();
    await eventually(() => status('Вечерние посты дадут больше просмотров'), (value) => value === 'REJECTED', 'the declined line');
    assert.equal(await runs(), 0, 'agreeing with a plain line started an agent');

    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(wide <= width, `the page is ${wide}px wide at ${width}px`);
    }
    await page.getByRole('button', { name: /^Согласен, запустить/ }).click();
    await eventually(runs, (count) => count === 1, 'the run the owner agreed to');
  },
};
