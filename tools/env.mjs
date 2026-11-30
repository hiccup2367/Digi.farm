// Tiny .env loader (no dependencies). Reads KEY=value lines from the repo's .env file
// into process.env without overwriting variables that are already set.
import { readFileSync, existsSync } from 'node:fs';

export function loadEnv(path = new URL('../.env', import.meta.url)) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
