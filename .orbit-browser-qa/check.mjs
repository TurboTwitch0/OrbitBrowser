import chrome from '@sparticuz/chromium';
import { spawnSync } from 'node:child_process';
process.env.CHROMIUM_EXECUTABLE_PATH = await chrome.executablePath();
{
  const res = spawnSync('npm', ["test"], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
  });
  process.stdout.write(res.stdout || '');
  process.stderr.write(res.stderr || '');
  if (res.status !== 0 || !/\bpass\s+552\b/.test(res.stdout) || !/\bskipped\s+0\b/.test(res.stdout)) process.exit(1);
}

{
  const res = spawnSync('npm', ["run","test:browser"], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
  });
  process.stdout.write(res.stdout || '');
  process.stderr.write(res.stderr || '');
  if (res.status !== 0 || !/\bpass\s+158\b/.test(res.stdout) || !/\bskipped\s+0\b/.test(res.stdout)) process.exit(1);
}

