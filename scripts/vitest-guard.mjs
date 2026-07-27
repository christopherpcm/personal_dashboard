#!/usr/bin/env node
/**
 * Trustworthy `vitest run` wrapper.
 *
 * WHY THIS EXISTS: the packages that boot an embedded Postgres via vitest
 * `globalSetup` (apps/api, packages/db) exit with code 0 even when tests FAIL.
 * Isolated cause: the teardown's `embedded-postgres` `pg.stop()` — skip the
 * stop() and a failing run correctly exits 1; call it and the code becomes 0.
 * Packages without that globalSetup (packages/shared) are unaffected.
 *
 * That made `pnpm test` — and therefore CI — green on red. This wrapper runs
 * vitest normally, streams its output unchanged, and then re-derives the real
 * result from vitest's own summary, so the exit code can be trusted again.
 *
 * Usage (package.json):  "test": "node ../../scripts/vitest-guard.mjs"
 * Any extra args are forwarded:  pnpm test -- test/foo.test.ts
 */
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const child = spawn('vitest', ['run', ...args], {
  stdio: ['inherit', 'pipe', 'pipe'],
  shell: process.platform === 'win32',
});

let captured = '';
for (const stream of [child.stdout, child.stderr]) {
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    captured += chunk;
    process.stdout.write(chunk); // stream through, unchanged
  });
}

child.on('error', (err) => {
  console.error('[vitest-guard] failed to spawn vitest:', err);
  process.exit(1);
});

child.on('close', (code) => {
  // Strip ANSI so the summary regexes match coloured output.
  const plain = captured.replace(/\[[0-9;]*m/g, '');

  // vitest summary lines, e.g. "Tests  1 failed | 280 passed (281)"
  const failed = /^\s*(?:Tests|Test Files)\s+\d+\s+failed/m.test(plain);
  // Guard against a silent no-op run (e.g. a bad path matching nothing).
  const ranSomething = /^\s*Tests\s+/m.test(plain) || /No test files found/.test(plain);

  if (failed) {
    if (code === 0) {
      console.error(
        '\n[vitest-guard] vitest reported FAILING tests but exited 0 ' +
          '(embedded-postgres teardown clobbers the code) — failing the run.',
      );
    }
    process.exit(1);
  }
  if (!ranSomething && code === 0) {
    console.error('\n[vitest-guard] no vitest summary found — treating as a failure.');
    process.exit(1);
  }
  process.exit(code ?? 1);
});
