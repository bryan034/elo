import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { LEGAL_VERSIONS } from './documents';

test('the documents shown carry the versions Profile accepts', () => {
  const source = readFileSync(join(process.cwd(), '../../services/profile-service/app/domain/legal.py'), 'utf8');
  const accepted = (name: string) => source.match(new RegExp(`^${name} = "([^"]+)"`, 'm'))?.[1];
  expect(LEGAL_VERSIONS).toEqual({ terms_version: accepted('TERMS_VERSION'), privacy_version: accepted('PRIVACY_VERSION') });
});
