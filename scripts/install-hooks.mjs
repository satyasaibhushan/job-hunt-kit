// Installs a pre-commit hook that refuses personal folders and runs the leak scan on staged content.
import { chmodSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const hooks = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], {cwd: root}).toString().trim();
const hook = path.resolve(root, hooks, 'pre-commit');
writeFileSync(hook, `#!/bin/sh
# Installed by npm run hooks.
blocked=$(git diff --cached --name-only --diff-filter=ACMR | grep -E '^(profile|data)/' || true)
if [ -n "$blocked" ]; then
  echo "Refusing to commit personal data under profile/ or data/:" >&2
  echo "$blocked" >&2
  exit 1
fi
exec node scripts/leak-scan.mjs --staged
`);
chmodSync(hook, 0o755);
console.log(`Installed ${path.relative(root, hook)}.`);
