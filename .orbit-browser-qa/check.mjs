import chrome from '@sparticuz/chromium';
import { spawnSync } from 'node:child_process';
process.env.CHROMIUM_EXECUTABLE_PATH = await chrome.executablePath();
const result = spawnSync(process.execPath, ["--test","--test-name-pattern=device release · Canvas","test/browser.test.js"], { stdio: 'inherit' });
process.exitCode = result.status ?? 1;
