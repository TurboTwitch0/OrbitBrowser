// Opt-in network check against a running Orbit deployment. A successful
// iframe request, a play event or a visible thumbnail is insufficient.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const site = process.env.LIVE_URL || 'https://orbitcloudbrowser.vercel.app/';
const file = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.';
const cases = [
  { name: 'WebM', url: file + 'webm' },
  { name: 'MP4', url: file + 'mp4' },
];
if (process.argv.includes('--youtube')) cases.push({
  name: 'YouTube', url: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
  player: 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1',
});
if (process.argv.includes('--vimeo')) cases.push({
  name: 'Vimeo', url: 'https://vimeo.com/76979871', player: 'https://player.vimeo.com/video/76979871?dnt=1',
});

const endpoint = process.env.HTTPS_PROXY || process.env.https_proxy;
const proxy = endpoint && new URL(endpoint);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
  ...(proxy && { proxy: {
    server: proxy.origin, bypass: 'localhost,127.0.0.1',
    ...(proxy.username && { username: decodeURIComponent(proxy.username), password: decodeURIComponent(proxy.password) }),
  } }),
});

try {
  for (const { name, url, player } of cases) {
    const page = await browser.newPage({ serviceWorkers: 'block', reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US' });
    page.setDefaultTimeout(24000);
    const mediaRequests = [];
    page.on('request', request => {
      if (request.url() === (player || url)) mediaRequests.push(request.resourceType());
    });
    try {
      await page.goto(site, { waitUntil: 'domcontentloaded' });
      const input = page.locator('#hero-search-input');
      await input.fill(url);
      await input.press('Enter');
      const button = action => page.getByRole('button', { name: action, exact: true });
      const start = button(player ? 'Load ' + name + ' player' : 'Play video');
      await start.waitFor();
      assert.equal(mediaRequests.length, 0, 'Media was requested before the button was pressed');
      await start.click();
      let view = page;
      if (player) {
        const embed = page.locator('iframe.orbit-media-frame');
        assert.equal(await embed.getAttribute('src'), player);
        view = await (await embed.elementHandle()).contentFrame();
        await view.locator('video').first().waitFor({ state: 'attached' });
        const play = view.getByRole('button', { name: /^Play(?: video)?(?: \(.+\))?$/i }).first();
        await play.click({ timeout: 10000 });
      }
      const playing = await view.waitForFunction(selector => {
        const video = document.querySelector(selector);
        if (video?.readyState >= 2 && video.videoWidth && video.currentTime > 0.5) {
          return { width: video.videoWidth, height: video.videoHeight, seconds: video.currentTime };
        }
      }, player ? 'video' : '.orbit-video video', { timeout: 15000 });
      assert.ok(mediaRequests.length > 0, 'The selected media source was never requested');
      const result = await playing.jsonValue();
      await button('Close player').click();
      await start.waitFor();
      assert.equal(await page.locator('.orbit-video video, .orbit-media-frame').count(), 0);
      console.log('PASS', name, result.width + '×' + result.height, result.seconds.toFixed(2) + 's', 'then closed');
    } catch (error) {
      process.exitCode = 1;
      console.error('FAIL', name, 'could not verify playback and close.', error.message.split('\n')[0]);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
