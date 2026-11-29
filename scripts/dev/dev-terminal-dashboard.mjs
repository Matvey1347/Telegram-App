import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const ENTER_PANEL = "\x1B[?1049h\x1B[?25l";
const LEAVE_PANEL = "\x1B[?25h\x1B[?1049l";
const REDRAW_PANEL = "\x1B[H\x1B[2J";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const ANSI = {
  cyan: "\x1B[36m",
  dim: "\x1B[2m",
  green: "\x1B[32m",
  red: "\x1B[31m",
  reset: "\x1B[0m",
};

export function createDevTerminalDashboard({
  title = "Local development",
  columns,
  stream = process.stdout,
  errorStream = process.stderr,
  interactive = Boolean(stream.isTTY) && process.env.TERM !== "dumb",
  spinnerIntervalMs = 100,
} = {}) {
  const services = new Map();
  const notices = [];
  let panelOpen = false;
  let disposed = false;
  let spinnerIndex = 0;
  let spinnerTimer;

  function register(id, { column, label, detail = "Waiting" }) {
    services.set(id, { column, label, detail, state: "waiting" });
  }

  function update(id, state, detail) {
    if (disposed) return;
    const service = services.get(id);
    if (!service) throw new Error(`Unknown development service: ${id}`);
    service.state = state;
    if (detail) service.detail = detail;
    if (!interactive) {
      stream.write(
        `${statusIcon(service.state, spinnerIndex)} ${service.column} · ${service.label} — ${service.detail}\n`,
      );
      spinnerIndex = (spinnerIndex + 1) % SPINNER.length;
      return;
    }
    render();
    synchronizeSpinner();
  }

  function render() {
    if (!interactive || disposed) return;
    const width = Math.max(1, (stream.columns || 80) - 1);
    const height = stream.rows || 24;
    const opening = !panelOpen;
    if (opening) {
      panelOpen = true;
      stream.on?.("resize", render);
      if (stream === process.stdout) process.once("exit", dispose);
    }
    const noticeBudget = Math.max(0, Math.min(6, height - 2));
    const noticeLines = noticeBudget
      ? notices
          .slice(-noticeBudget)
          .flatMap(({ message }) =>
            message
              .split("\n")
              .flatMap((line) => wrapTerminalLine(line, width)),
          )
          .slice(-noticeBudget)
      : [];
    const lines = dashboardLines({
      title,
      columns,
      services,
      spinnerIndex,
      colors: true,
      width,
      height: height - noticeLines.length,
    });
    spinnerIndex = (spinnerIndex + 1) % SPINNER.length;
    stream.write(
      `${opening ? ENTER_PANEL : ""}${REDRAW_PANEL}${[...lines, ...noticeLines].join("\r\n")}`,
    );
  }

  function notice(message) {
    printNotice(`ℹ ${message}`);
    if (interactive) render();
  }

  function printNotice(message, error = false) {
    if (!interactive || disposed) {
      (error ? errorStream : stream).write(`${message}\n`);
      return;
    }
    notices.push({ message: stripVTControlCharacters(message), error });
  }

  function fail(id, error, recentLines = []) {
    if (disposed) return;
    const service = services.get(id);
    if (!service) throw new Error(`Unknown development service: ${id}`);
    service.state = "failed";
    service.detail = conciseError(error);
    const details = recentLines.filter(isUsefulDiagnostic).slice(-8);
    if (details.length) {
      printNotice(
        `${serviceLabel(service)} recent diagnostic output:\n${details.map((line) => `  ${compactLine(line)}`).join("\n")}`,
        true,
      );
    }
    if (!interactive) {
      stream.write(
        `✗ ${service.column} · ${service.label} — ${service.detail}\n`,
      );
      return;
    }
    render();
    synchronizeSpinner();
  }

  function synchronizeSpinner() {
    const hasStartingService = [...services.values()].some(
      (service) => service.state === "starting",
    );
    if (hasStartingService && !spinnerTimer) {
      spinnerTimer = setInterval(render, spinnerIntervalMs);
      spinnerTimer.unref?.();
      return;
    }
    if (!hasStartingService && spinnerTimer) {
      clearInterval(spinnerTimer);
      spinnerTimer = undefined;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (spinnerTimer) clearInterval(spinnerTimer);
    spinnerTimer = undefined;
    if (!panelOpen) return;
    stream.off?.("resize", render);
    if (stream === process.stdout) process.off("exit", dispose);
    stream.write(LEAVE_PANEL);
    for (const { message, error } of notices) printNotice(message, error);
    stream.write(
      `${dashboardLines({
        title,
        columns,
        services,
        width: Math.max(1, (stream.columns || 80) - 1),
      }).join("\n")}\n`,
    );
  }

  return { register, update, render, notice, fail, dispose };
}

export function dashboardLines({
  title,
  columns = [],
  services,
  spinnerIndex = 0,
  colors = false,
  width = 80,
  height = Infinity,
}) {
  if (!columns.length || width < 12)
    return compactDashboard(
      title,
      columns,
      services,
      spinnerIndex,
      colors,
      width,
      height,
    );
  const groups = columns.map((column) => ({
    ...column,
    items: [...services.values()].filter(
      (service) => service.column === column.id,
    ),
  }));
  const sideBySide = columns.length === 1 || width >= columns.length * 33 + 1;
  const count = sideBySide ? columns.length : 1;
  const columnWidth = Math.min(
    sideBySide ? 36 : 75,
    Math.floor((width - 1) / count) - 3,
  );
  const formatRow = (cells) => `│ ${cells.join(" │ ")} │`;
  const totalWidth = count * (columnWidth + 3) + 1;
  const heading = truncateTerminalLine(title, totalWidth - 5, false);
  const lines = [
    `╭─ ${heading} ${"─".repeat(totalWidth - stringWidth(heading) - 5)}╮`,
  ];
  for (const group of sideBySide
    ? [groups]
    : groups.map((column) => [column])) {
    lines.push(
      formatRow(
        group.map(({ label }) => truncateTerminalLine(label, columnWidth)),
      ),
    );
    for (
      let index = 0;
      index < Math.max(1, ...group.map(({ items }) => items.length));
      index += 1
    ) {
      lines.push(
        formatRow(
          group.map(({ items }) =>
            formatService(items[index], spinnerIndex, columnWidth, colors),
          ),
        ),
      );
    }
  }
  lines.push(`╰${"─".repeat(totalWidth - 2)}╯`);
  return lines.length <= height
    ? lines
    : compactDashboard(
        title,
        columns,
        services,
        spinnerIndex,
        colors,
        width,
        height,
      );
}

function compactDashboard(
  title,
  columns,
  services,
  spinnerIndex,
  colors,
  width,
  height,
) {
  const labels = new Map(columns.map(({ id, label }) => [id, label]));
  const items = [...services.values()];
  if (height === 1) {
    return [
      truncateTerminalLine(
        `${title} · ${items.filter(({ state }) => state === "ready").length}/${items.length} ready`,
        width,
        false,
      ),
    ];
  }
  const lines = [truncateTerminalLine(title, width, false)];
  const visible = items.length >= height ? height - 2 : items.length;
  for (const service of items.slice(0, visible)) {
    lines.push(
      formatService(
        {
          ...service,
          label: `${labels.get(service.column) ?? service.column} · ${service.label}`,
        },
        spinnerIndex,
        width,
        colors,
      ),
    );
  }
  if (visible < items.length)
    lines.push(
      truncateTerminalLine(
        `… ${items.length - visible} more services`,
        width,
        false,
      ),
    );
  return lines;
}

function formatService(service, spinnerIndex, width, colors) {
  if (!service) return "—".padEnd(width);
  const icon = statusIcon(service.state, spinnerIndex);
  const line = truncateTerminalLine(
    compactLine(
      stripVTControlCharacters(`${icon} ${service.label} — ${service.detail}`),
    ),
    width,
  );
  if (!colors) return line;
  return `${statusIcon(service.state, spinnerIndex, true)}${line.slice(icon.length)}`;
}

function truncateTerminalLine(value, width, pad = true) {
  let cells = stringWidth(value);
  if (cells > width) {
    let end = 0;
    cells = 0;
    for (const { segment } of graphemes.segment(value)) {
      const next = cells + stringWidth(segment);
      if (next >= width) break;
      cells = next;
      end += segment.length;
    }
    value = `${value.slice(0, end)}…`;
    cells += 1;
  }
  return pad ? value + " ".repeat(width - cells) : value;
}

function wrapTerminalLine(value, width) {
  const lines = [];
  let line = "";
  for (const word of value.trim().split(/\s+/u)) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && stringWidth(candidate) > width) {
      lines.push(line);
      line = "";
    }
    line = line ? candidate : truncateTerminalLine(word, width, false);
  }
  lines.push(line);
  return lines;
}

function statusIcon(state, spinnerIndex, colors = false) {
  const [icon, color] =
    state === "ready"
      ? ["✓", ANSI.green]
      : state === "failed"
        ? ["✗", ANSI.red]
        : state === "starting"
          ? [SPINNER[spinnerIndex], ANSI.cyan]
          : ["·", ANSI.dim];
  return colors ? `${color}${icon}${ANSI.reset}` : icon;
}

function serviceLabel(service) {
  return service ? `${service.column}/${service.label}` : "Development service";
}

export function compactLine(line) {
  return String(line).replace(/\s+/gu, " ").trim().slice(0, 320);
}

export function conciseError(error) {
  return compactLine(error instanceof Error ? error.message : String(error));
}

export function isUsefulDiagnostic(line) {
  return /(?:^ERROR in\b|\bTS\d{4}\b|\bEADDRINUSE\b|\bERR_PNPM\b|\bPrismaClient\w*Error\b|\[.*\]\s+ERROR\b|\b(?:Unhandled|Fatal)\b|\bError:\s|\b(?:recovery|startup) failed\b|did not become ready)/u.test(
    line,
  );
}

export function createOutputCapture({
  onDiagnostic = () => {},
  onLine = () => {},
} = {}) {
  const recentLines = [];
  let pending = "";
  return {
    write(chunk) {
      pending += String(chunk);
      const lines = pending.split(/\r?\n/u);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        onLine(line);
        recentLines.push(line);
        if (recentLines.length > 40) recentLines.shift();
        if (isUsefulDiagnostic(line)) onDiagnostic(compactLine(line));
      }
    },
    recentLines() {
      return [...recentLines];
    },
  };
}
