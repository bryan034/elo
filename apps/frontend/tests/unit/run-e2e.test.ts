import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';

const runner = join(dirname(fileURLToPath(import.meta.url)), '../../scripts/run-e2e.mjs');
const playwright = createRequire(import.meta.url).resolve('@playwright/test');
let fixtureDir: string;

beforeAll(() => {
  fixtureDir = mkdtempSync(join(tmpdir(), 'elo-e2e-runner-'));
  for (const spec of ['career', 'roadmap']) {
    writeFileSync(join(fixtureDir, `${spec}.spec.cjs`), [
      `const { test } = require(${JSON.stringify(playwright)});`,
      `test('${spec} fixture', () => {});`,
    ].join('\n'));
  }
});

afterAll(() => rmSync(fixtureDir, { recursive: true }));

function run(args: string[], ci = '') {
  const result = spawnSync(process.execPath, [runner, ...args], {
    cwd: fixtureDir,
    encoding: 'utf8',
    env: { ...process.env, CI: ci },
  });
  if (result.error) throw result.error;
  return result;
}

test('local browser runs require a test filter or an explicit full-suite request', () => {
  const result = run(['--reporter=line']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Select a Playwright spec');
  expect(result.stdout).not.toContain('Running');
});

test.each([
  ['career.spec.cjs:2'],
  ['--grep', 'career fixture'],
])('runs just the selected fixture with %j', (...args) => {
  const result = run(args);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('1 passed');
});

test('a filter that matches no tests fails before running', () => {
  const result = run(['missing.spec.cjs']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('No Playwright tests matched the selection.');
});

test.each([
  { args: ['--all'], ci: '' },
  { args: [], ci: 'true' },
])('allows the full fixture suite with $args and CI="$ci"', ({ args, ci }) => {
  const result = run(args, ci);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('2 passed');
});
