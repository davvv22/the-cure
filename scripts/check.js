import { readdirSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : [`${d}/${f}`]));
for (const f of ['api', 'lib', 'public'].flatMap(walk).filter((f) => f.endsWith('.js'))) execFileSync(process.execPath, ['--check', f]);
const leak = walk('public').filter((f) => /SUPABASE_|sb_secret_|eyJhbGci|process\.env/.test(readFileSync(f, 'utf8')));
if (leak.length) { console.error('secret-like strings in', leak); process.exit(1); }
console.log('syntax ok; no secret references in public/');
