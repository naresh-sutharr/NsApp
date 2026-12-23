// One browser for every suite, two suites at a time (E2E_JOBS overrides). Usage: node tests/e2e/run.mjs [suite...]
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { options } from './kit.mjs';
const names = process.argv.slice(2), server = await chromium.launchServer(options);
const files = (names.length ? names : ['media', 'social', 'chat', 'call']).map((n) => path.join(import.meta.dirname, `${n}.test.mjs`));
spawn(process.execPath, ['--test', '--test-force-exit', `--test-concurrency=${process.env.E2E_JOBS ?? 2}`, ...files], { stdio: 'inherit', env: { ...process.env, BROWSER_WS: server.wsEndpoint() } }).on('exit', async (c) => { await server.close(); process.exit(c ?? 1); });
