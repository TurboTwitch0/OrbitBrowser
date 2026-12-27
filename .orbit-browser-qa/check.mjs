import chrome from '@sparticuz/chromium';
import { spawnSync } from 'node:child_process';
process.env.CHROMIUM_EXECUTABLE_PATH = await chrome.executablePath();

const offline = spawnSync('npm', ['run','test:offline'], { stdio: 'inherit' });
process.exitCode = offline.status ?? 1;
