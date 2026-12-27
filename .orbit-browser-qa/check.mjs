import chrome from '@sparticuz/chromium';
import { spawnSync } from 'node:child_process';
process.env.CHROMIUM_EXECUTABLE_PATH = await chrome.executablePath();

import assert from 'node:assert/strict';
const live = spawnSync('npm', ['run','test:live'], {
  env: { ...process.env, LIVE_URL: 'https://orbitcloudbrowser.vercel.app/', ORBIT_EXPECTED_COMMIT: 'dbd724ade2f5c67eecdff1dbab20f7e30023f37d', ORBIT_VERIFY_ASSETS: '1' },
  stdio: 'inherit',
});
assert.equal(live.status, 0);
const chromeCases = spawnSync(process.execPath, ['--test','--test-reporter=tap','test/qa-live.mjs'], {encoding:'utf8'});
console.log(chromeCases.stdout);
console.error(chromeCases.stderr);
assert.equal(chromeCases.status, 0);
assert.match(chromeCases.stdout, /# pass 4\b/);
assert.match(chromeCases.stdout, /# skipped 0\b/);
