import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const forbidden = [
  /\/dev\/(?:reset|sample|account-type|role)|\/auth\/local-accounts|\/pilot\/postings|\/events\/external/,
  /\/socials\/events\/community\b|\/events\/community(?:["'`?]|\$\{|$|\/(?:calendar|going|hosting)\b)/,
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /mongodb(?:\+srv)?:\/\//,
  /\b(?:sk_live_|rk_live_|whsec_|sk-proj-|sk-or-v1-|GOCSPX-)[a-zA-Z0-9_-]{16,}/,
];

for (const root of ['.next/static', 'public']) {
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    const body = readFileSync(path, 'utf8');
    if (path.endsWith('.map') || forbidden.some(pattern => pattern.test(body))) {
      console.error('Browser build blocked. Check public assets for credentials, source maps or development API calls.');
      process.exit(1);
    }
  }
}
