#!/usr/bin/env node
// Privacy guard (PLAN.md §8). The repo is public; personal financial data must never be committed.
// Scans tracked + untracked-not-ignored files and exits 1 if anything looks like real personal data:
//   - a backup file by name (*.retirement-backup*.json, retirement-backup-*.json)
//   - a backup envelope ("app": "retirement-planner" together with "data")
//   - SSN-like numbers (NNN-NN-NNNN)
//   - e-mail addresses (example/test domains and bot addresses allowed)
//   - 9+ digit runs that look like account numbers (not in data/market/ or lockfiles)
// Usage: node scripts/check-privacy.mjs [--root <dir>]   (default root: the repo containing this script)
// A line containing `privacy-check: allow` is skipped (use sparingly, with a reason).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const argRoot = process.argv.indexOf('--root');
const ROOT = argRoot > 0 ? process.argv[argRoot + 1] : join(dirname(fileURLToPath(import.meta.url)), '..');

const BACKUP_NAME = /(\.retirement-backup[^/]*\.json|(^|\/)retirement-backup-[^/]*\.json)$/i;
const SCANNED = (p) =>
  /^(src|public|tests|scripts)\//.test(p) ||
  (/^data\//.test(p) && !/^data\/market\//.test(p)) ||
  /^[^/]+\.(json|md)$/.test(p);
const BINARY = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|wasm|zip|gz|pdf)$/i;
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/;

const ENVELOPE_APP = /"app"\s*:\s*"retirement-planner"/;
const ENVELOPE_DATA = /"data"\s*:\s*\{/;
const SSN = /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
const ALLOWED_EMAIL_DOMAIN = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost|anthropic\.com|users\.noreply\.github\.com)$/i;
const LONG_DIGITS = /(?<![\w.])\d{9,}(?![\w.])/g;
// Well-known non-personal constants: round numbers, 2^n and 2^n - 1, common hash/PRNG constants.
const KNOWN_CONSTANTS = new Set(['1000000007', '2147483647', '2654435761', '2246822519', '3266489917', '668265263', '374761393']);
function isBenignNumber(s) {
  if (/^[1-9]\d{0,2}0{6,}$/.test(s)) return true; // round amounts like 1500000000
  if (KNOWN_CONSTANTS.has(s)) return true;
  if (s.length <= 20) {
    const n = BigInt(s);
    const isPow2 = (x) => x > 0n && (x & (x - 1n)) === 0n;
    if (isPow2(n) || isPow2(n + 1n)) return true;
  }
  return false;
}
const ALLOW_LINE = 'privacy-check: allow';

function listFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
    });
    return [...new Set(out.split('\0').filter(Boolean))];
  } catch {
    // Not a git checkout (e.g. test fixture): walk the tree.
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'dev-dist') continue;
        const abs = join(dir, name);
        if (statSync(abs).isDirectory()) walk(abs);
        else files.push(relative(root, abs).split(sep).join('/'));
      }
    };
    walk(root);
    return files;
  }
}

const problems = [];
const report = (file, line, what) => problems.push(`${file}${line ? `:${line}` : ''}: ${what}`);

for (const file of listFiles(ROOT)) {
  if (BACKUP_NAME.test(file)) {
    report(file, 0, 'looks like an exported backup file (personal data) — remove it from the repo');
    continue;
  }
  if (!SCANNED(file) || BINARY.test(file)) continue;
  let text;
  try {
    text = readFileSync(join(ROOT, file), 'utf8');
  } catch {
    continue; // deleted in the working tree
  }
  const lock = LOCKFILE.test(file);
  if (lock) continue;

  if (ENVELOPE_APP.test(text) && ENVELOPE_DATA.test(text)) {
    report(file, 0, 'contains a backup envelope ("app": "retirement-planner" with "data")');
  }
  const lines = text.split('\n');
  lines.forEach((ln, i) => {
    if (ln.includes(ALLOW_LINE)) return;
    const n = i + 1;
    if (SSN.test(ln)) report(file, n, 'SSN-like number');
    for (const m of ln.matchAll(EMAIL)) {
      if (!ALLOWED_EMAIL_DOMAIN.test(m[0].split('@')[1])) report(file, n, `e-mail address ${m[0]}`);
    }
    for (const m of ln.matchAll(LONG_DIGITS)) {
      if (!isBenignNumber(m[0])) report(file, n, `9+ digit number (account-number-like): ${m[0]}`);
    }
  });
}

if (problems.length) {
  console.error(`Privacy check FAILED — ${problems.length} problem(s). Personal data must never be committed:\n`);
  for (const p of problems) console.error('  ' + p);
  console.error(`\nIf a match is a false positive, rewrite it or add "${ALLOW_LINE}" with a reason on that line.`);
  process.exit(1);
}
console.log('Privacy check passed.');
