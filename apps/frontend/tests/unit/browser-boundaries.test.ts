import { globSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { proxy } from '@/proxy';

afterEach(() => vi.unstubAllEnvs());

test.each(['/login', '/dashboard', '/jobs'])('browser connections stay within the production policy on %s', path => {
  vi.stubEnv('NODE_ENV', 'production');
  const response = proxy(new NextRequest(`https://elo.example${path}`));
  const rules = response.headers.get('Content-Security-Policy')?.split(';').map(rule => rule.trim().split(/\s+/));
  const sources = (name: string) => rules?.find(([directive]) => directive === name)?.slice(1).sort();
  expect(sources('font-src')).toEqual(["'self'"]);
  expect(sources('connect-src')).toEqual(["'self'", 'https://accounts.google.com/gsi/']);
});

function fontFiles(css: string) {
  const files: string[] = [];
  for (const [face] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@font-face\s*\{[^}]*\}/gi)) {
    for (const [, , url] of face.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gis)) {
      const source = new URL(url, 'https://elo.example/');
      if (!url.startsWith('/fonts/') || !source.pathname.startsWith('/fonts/')) {
        throw new Error(`Expected a bundled font, got ${url}`);
      }
      files.push(join('public', source.pathname));
    }
  }
  return files;
}

test('stylesheet fonts resolve to nonempty bundled assets', () => {
  const files = globSync('src/**/*.css').flatMap(path => fontFiles(readFileSync(path, 'utf8')));
  expect(files.length).toBeGreaterThan(0);
  for (const path of files) {
    const asset = statSync(path);
    expect(asset.isFile() && asset.size > 0, path).toBe(true);
  }
});

test.each(['https://cdn.example/fonts/external font.woff2', '//cdn.example/fonts/external.woff2', '/fonts/../private.ttf'])(
  'rejects a non-bundled fallback font at %s',
  url => {
    expect(() => fontFiles(`@font-face { src: url('/fonts/local.woff2'), url("${url}"); }`)).toThrow('Expected a bundled font');
  },
);
