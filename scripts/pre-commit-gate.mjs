import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VALIDATE_SCRIPT = join(__dirname, 'validate.mjs');

function allow() {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
}

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: 'deny', reason }));
}

try {
  const raw = readFileSync(0, 'utf-8').trim();
  if (!raw) {
    allow();
    process.exit(0);
  }
  const payload = JSON.parse(raw);
  const cmd = String(payload?.toolCall?.args?.CommandLine || '');

  if (!/\bgit\b[\s\S]*\bcommit\b/i.test(cmd) || /\s--help\b/i.test(cmd)) {
    allow();
    process.exit(0);
  }

  try {
    execFileSync(process.execPath, [VALIDATE_SCRIPT], { encoding: 'utf-8', stdio: 'pipe' });
    allow();
  } catch (err) {
    const output = [err?.stdout, err?.stderr]
      .filter(Boolean)
      .map((s) => String(s).trim())
      .join('\n');
    deny(`big-harness validation failed before git commit:\n${output || err.message}`);
  }
} catch {
  allow();
}
