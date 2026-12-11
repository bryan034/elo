import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const cli = require.resolve('@playwright/test/cli');
const args = process.argv.slice(2);
const all = args[0] === '--all';
if (all) args.shift();

const [selection = ''] = args;
const inspection = ['--list', '--help', '-h'].includes(selection);
const hasSelection = selection && (!selection.startsWith('-') || /^(--grep|-g)(=|$)/.test(selection));
if (!process.env.CI && !all && !inspection && !hasSelection) {
  console.error('Select a Playwright spec, optionally with :line, or start with --grep and a test title. Use --all for the full suite.');
  process.exit(1);
}

if (inspection) {
  const run = spawnSync(process.execPath, [cli, 'test', ...args], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exit(run.status ?? 1);
}

const discovered = spawnSync(process.execPath, [
  cli, 'test', ...args, '--list', '--pass-with-no-tests', '--reporter=json',
], { encoding: 'utf8' });

if (discovered.error) throw discovered.error;
if (discovered.status !== 0) {
  process.stdout.write(discovered.stdout ?? '');
  process.stderr.write(discovered.stderr ?? '');
  process.exit(discovered.status ?? 1);
}

const report = JSON.parse(discovered.stdout);
const hasTests = (suites) => suites.some((suite) =>
  (suite.specs ?? []).some((spec) => (spec.tests ?? []).length > 0)
  || hasTests(suite.suites ?? []));

if (!hasTests(report.suites ?? [])) {
  if (hasSelection) {
    console.error('No Playwright tests matched the selection.');
    process.exit(1);
  }
  console.log('No Playwright tests found; passing without building or starting Next.js.');
  process.exit(0);
}

const run = spawnSync(process.execPath, [cli, 'test', ...args], { stdio: 'inherit' });
if (run.error) throw run.error;
process.exit(run.status ?? 1);
