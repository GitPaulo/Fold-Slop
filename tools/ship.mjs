#!/usr/bin/env node
// Ship to production (GitHub Pages).
//
// Production is whatever is on `main`: the CI workflow verifies every push and
// deploys main to Pages. This script runs the same gate locally first so a bad
// build never reaches the remote, then pushes main and (if the GitHub CLI is
// available) follows the deploy run.
//
// Usage: npm run ship            verify + push main + watch the deploy
//        npm run ship -- --no-watch
import { spawnSync } from 'node:child_process';

const args = new Set(process.argv.slice(2));

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    stdio: opts.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0 && !opts.allowFail) {
    console.error(`\n✖ ${cmd} ${cmdArgs.join(' ')} failed`);
    process.exit(res.status ?? 1);
  }
  return res;
}

const git = (...a) => run('git', a, { capture: true }).stdout.trim();

const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
if (branch !== 'main') {
  console.error(`✖ Ship from main (currently on "${branch}"). Merge your branch first.`);
  process.exit(1);
}
if (git('status', '--porcelain')) {
  console.error('✖ Working tree is not clean. Commit or stash first.');
  process.exit(1);
}

run('git', ['fetch', 'origin', 'main']);
const behind = git('rev-list', '--count', 'HEAD..origin/main');
if (behind !== '0') {
  console.error(`✖ Local main is ${behind} commit(s) behind origin/main. Pull first.`);
  process.exit(1);
}

console.info('▶ Running the full verification gate (lint, format, types, tests, build, e2e)…');
run('npm', ['run', 'verify']);

console.info('▶ Pushing main…');
run('git', ['push', 'origin', 'main']);

const hasGh = run('gh', ['--version'], { capture: true, allowFail: true }).status === 0;
if (hasGh && !args.has('--no-watch')) {
  console.info('▶ Following the CI & Deploy run…');
  // Give GitHub a moment to register the push-triggered run.
  spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},5000)']);
  const id = run(
    'gh',
    [
      'run',
      'list',
      '--branch',
      'main',
      '--workflow',
      'ci.yml',
      '--limit',
      '1',
      '--json',
      'databaseId',
      '--jq',
      '.[0].databaseId',
    ],
    { capture: true, allowFail: true },
  ).stdout?.trim();
  if (id) run('gh', ['run', 'watch', id, '--exit-status'], { allowFail: true });
} else {
  console.info('✔ Pushed. The CI & Deploy workflow publishes main to GitHub Pages.');
}
