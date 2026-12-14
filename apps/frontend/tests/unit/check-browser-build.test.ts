import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const checker = join(process.cwd(), 'scripts/check-browser-build.mjs');

function check(file: string, content: string) {
 const cwd = mkdtempSync(join(tmpdir(), 'elo-browser-build-'));
 try {
  mkdirSync(join(cwd, '.next/static/chunks'), { recursive: true });
  mkdirSync(join(cwd, 'public'));
  writeFileSync(join(cwd, file), content);
  return spawnSync(process.execPath, [checker], { cwd, encoding: 'utf8' });
 } finally {
  rmSync(cwd, { recursive: true });
 }
}

test('allows a public Google client ID', () => {
 expect(check('.next/static/chunks/login.js', 'test.apps.googleusercontent.com').status).toBe(0);
});

test.each([
 ['.next/static/chunks/page.js', '/api/v1/profile/dev/account-type'],
 ['.next/static/chunks/login.js', '/auth/local-accounts'],
 ['public/vendor.js.map', 'synthetic source'],
 ['public/config.json', 'mongodb://synthetic.invalid'],
 ['.next/static/chunks/page.js', 'sk_live_' + 'synthetic'.repeat(3)],
])('blocks restricted output in %s without logging the content', (file, content) => {
 const result = check(file, content);
 expect(result.status).toBe(1);
 expect(result.stderr).toContain('Browser build blocked');
 expect(result.stdout + result.stderr).not.toContain(content);
});
