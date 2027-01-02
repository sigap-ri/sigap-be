// `npm run check:words` — kata terlarang (CLAUDE.md » Aturan produk) di seluruh repo backend, kecuali folder hasil build.
// Pola: config/banned-words.txt (sama dengan repo frontend: task Gradle `checkDesignRules` dan admin `check:words`).
// Pengecualian persis per identifier pihak ketiga: config/banned-words-allow.txt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(ROOT, 'config');
const lines = (f) => fs.readFileSync(path.join(CONFIG, f), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const patterns = lines('banned-words.txt').map((p) => new RegExp(p, 'i'));
const allowed = lines('banned-words-allow.txt');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-tools', 'coverage', '.data', '.git']);
// CLAUDE.md wajib menyebut kata terlarang untuk menjelaskan aturannya (sama dengan repo frontend: tidak dipindai).
// .env berisi kredensial: baris yang cocok akan tercetak ke terminal.
const SKIP_FILES = new Set(['CLAUDE.md', '.env']);
const TEXT = /\.(ts|js|mjs|cjs|json|sql|md|txt|yaml|yml|toml|example)$/i;

const problems = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(p);
    } else if (!SKIP_FILES.has(e.name) && (TEXT.test(e.name) || e.name.startsWith('.env'))) {
      fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
        let checked = `${path.relative(ROOT, p)} ${line}`;
        for (const id of allowed) checked = checked.split(id).join('');
        for (const re of patterns) if (re.test(checked)) problems.push(`${path.relative(ROOT, p)}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
  }
}
walk(ROOT);
if (problems.length) {
  console.error(`Kata terlarang ditemukan (${problems.length}):\n` + problems.join('\n'));
  process.exit(1);
}
console.log(`OK: tanpa kata terlarang (${patterns.length} pola, ${allowed.length} pengecualian pihak ketiga).`);
