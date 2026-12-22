import { agentReportMessages } from './agent-report-html';

describe('agent report for Telegram', () => {
  const item = (title: string, text = 'Просмотры выросли') => ({
    title,
    failed: false,
    report: { summary: text, sections: [{ title: 'Цифры', items: [text] }] },
  });

  it('escapes outside text and links to the page', () => {
    const [message] = agentReportMessages(
      'Агент публикаций',
      [item('<b>Канал</b>', 'a < b & c')],
      'https://app.example.test/ai/agents',
    );
    expect(message).toContain('&lt;b&gt;Канал&lt;/b&gt;');
    expect(message).toContain('a &lt; b &amp; c');
    expect(message).toContain('href="https://app.example.test/ai/agents"');
  });

  it('splits many channels into messages Telegram accepts', () => {
    const messages = agentReportMessages(
      'Агент публикаций',
      Array.from({ length: 12 }, (_, i) => item(`Канал ${i}`, 'x'.repeat(390))),
    );
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.every((message) => message.length <= 4096)).toBe(true);
    expect(messages.join('').match(/Канал \d+/g)).toHaveLength(12);
  });
});
