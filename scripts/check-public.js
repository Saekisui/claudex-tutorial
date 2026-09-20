import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
let files;
try {
  files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean);
} catch {
  // A clean source archive has no Git metadata. Ignore local runtime files.
  const walk = (dir = '.') => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (['.git', '.data', '.runtime', 'node_modules', '.env'].includes(entry.name)) return [];
    const path = dir === '.' ? entry.name : dir + '/' + entry.name;
    return entry.isDirectory() ? walk(path) : [path];
  });
  files = walk();
}
const patterns = [/-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/, /(?:sk-[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,})/, /\/Users\/[a-z][a-z0-9_-]+\//i];
let failures = 0;
for (const file of new Set(files)) {
  if (!existsSync(file)) continue;
  if (/^(?:\.data|\.runtime|node_modules)\//.test(file) || /(?:^|\/)(?:auth\.json|\.env)$/.test(file)) { console.error('Forbidden runtime file:', file); failures++; continue; }
  if (file === 'scripts/check-public.js' || !/\.(?:js|json|md|html|css|yml)$/.test(file)) continue;
  if (patterns.some(pattern => pattern.test(readFileSync(file, 'utf8')))) { console.error('Review sensitive pattern:', file); failures++; }
}
if (failures) process.exitCode = 1;
else console.log('Public-tree checks passed (patterns and runtime artifacts; Git history excluded).');
