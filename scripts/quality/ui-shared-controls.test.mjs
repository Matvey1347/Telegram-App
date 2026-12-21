import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectUiSharedControls,
  staleAllowlistFiles,
  uiSharedControlsFailures,
} from "./ui-shared-controls.mjs";

const FEATURE = "apps/web/src/components/features/growth/ad-sales/new-modal.tsx";
const rules = (file, source) =>
  inspectUiSharedControls(file, source).map((item) => item.rule);

test("flags native date and number inputs, with Input and input spellings", () => {
  const source = `
    <Input type="datetime-local" value={x} />
    <input type="time" />
    <Input
      onChange={(e) => setX(e.target.value > 1)}
      type="number"
    />
    <input type="checkbox" />`;
  assert.deepEqual(rules(FEATURE, source), [
    "native-date-input",
    "native-date-input",
    "native-number-input",
  ]);
});

test("flags a native select and a browser dialog", () => {
  assert.deepEqual(rules(FEATURE, "<select><option/></select>"), ["native-select"]);
  assert.deepEqual(rules(FEATURE, "if (window.confirm('x')) {}"), ["browser-dialog"]);
});

test("money field must show its currency; other decimal-free inputs pass", () => {
  assert.deepEqual(rules(FEATURE, '<Input inputMode="decimal" value={p} />'), [
    "money-input-without-currency",
  ]);
  assert.deepEqual(
    rules(FEATURE, '<CurrencyAmountInput inputMode="decimal" currency="USD" />'),
    [],
  );
  assert.deepEqual(rules(FEATURE, '<Input inputMode="numeric" />'), []);
  assert.deepEqual(
    rules("products/finance/web/components/ledger/x.tsx", '<Input inputMode="decimal" />'),
    [],
  );
});

test("an account Select needs option icons; an iconised one passes", () => {
  const bare = `<Select>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>`;
  const icons = `<Select>{accounts.map((a) => <option key={a.id} value={a.id} data-icon-emoji="💳">{a.name}</option>)}</Select>`;
  const spread = `<Select>{accounts.map((a) => <option key={a.id} {...accountIconProps(a)}>{a.name}</option>)}</Select>`;
  const plain = `<Select>{modes.map((m) => <option key={m}>{m}</option>)}</Select>`;
  assert.deepEqual(rules(FEATURE, bare), ["select-without-icons"]);
  assert.deepEqual(rules(FEATURE, icons), []);
  assert.deepEqual(rules(FEATURE, spread), []);
  assert.deepEqual(rules(FEATURE, plain), []);
});

test("shared primitives, tests and non-UI files are not scanned", () => {
  const source = '<input type="date" />';
  assert.deepEqual(rules("apps/web/src/components/ui/date-inputs.tsx", source), []);
  assert.deepEqual(rules("apps/web/src/components/x/a.test.tsx", source), []);
  assert.deepEqual(rules("apps/api/src/a.tsx", source), []);
});

test("rejects a new native control and passes the allow-listed one", () => {
  const source = '<Input type="date" />';
  assert.match(
    uiSharedControlsFailures(FEATURE, source, {}).join("\n"),
    /adds 1 native-date-input.*DateInput/,
  );
  assert.deepEqual(
    uiSharedControlsFailures(FEATURE, source, { [FEATURE]: { "native-date-input": 1 } }),
    [],
  );
  assert.match(
    uiSharedControlsFailures(FEATURE, source + source, {
      [FEATURE]: { "native-date-input": 1 },
    }).join("\n"),
    /adds 1 native-date-input/,
  );
});

test("allowance must shrink with the code and drop deleted files", () => {
  assert.match(
    uiSharedControlsFailures(FEATURE, "<Input />", {
      [FEATURE]: { "native-date-input": 1 },
    }).join("\n"),
    /reduced native-date-input from 1 to 0/,
  );
  assert.match(
    staleAllowlistFiles({ "apps/web/src/gone.tsx": {} }, [FEATURE]).join("\n"),
    /gone\.tsx no longer exists/,
  );
});
