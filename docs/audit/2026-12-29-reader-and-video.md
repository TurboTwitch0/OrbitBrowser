# Browsing and playback checks

The original production build, `562d835`, showed a site description for the YouTube Developers demo. The Reader API rejected MDN’s public WebM with HTTP 415. Hacker News and MDN returned readable text, but following a link required leaving Orbit.

## What changed

- **Public video links.** A recognized YouTube or Vimeo URL opens a local card. Load connects to the provider’s own player in a sandbox. The constructed URL includes only the video ID, provider privacy or inline playback options and a supported YouTube time offset. Third-party scripts stay inside the frame. Reader text and the original address are accessible separately.
- **Direct files.** For a public WebM, MP4 or Ogg video the Reader service checks the final HTTPS response, respects attachment and embedding restrictions, reports the MIME type and closes the response. Play uses the browser’s native video element with anonymous cross-origin access. A file extension alone cannot select this path.
- **Video discovery.** An explicit search on Wikimedia Commons requests media metadata. Orbit shows up to six eligible originals, with size and credit links. Selecting a result can reuse the metadata from that same search in memory. The browser requests the video only on Play. Pasted and restored URLs receive the ordinary Reader checks.
- **Restricted sites.** When a site forbids framing, public Reader text can now include a separate list of up to 20 HTTPS destinations. The parser favors article links, filters menu and hidden content, resolves links on the final site and discards unsafe addresses. Orbit rechecks the addresses in the browser. No link is fetched automatically. A site that needs sign-in or permission still controls access.

## Reproduce

1. Run `npm test` and `npm run test:browser`. The browser suite creates a small WebM in memory. It supplies a broken file first and verifies that retry decodes frames and advances playback. The provider fixtures check controls and navigation only.
2. Run `npm run build` followed by `node scripts/mobile-audit.mjs --browser-pane`. Set `ORBIT_SEARCH_SHOTS` to a scratch directory for screenshots and `ORBIT_AUDIT_OUT` for a separate JSON report. Set `ORBIT_TEST_BROWSER` to `firefox` or `webkit` to repeat with another engine.
3. Run `node scripts/verify-offline.mjs` and `node scripts/verify-updates.mjs` against the built app. The disconnected search check must find one web status. Video announcements use an independent polite live region.
4. Run `node scripts/verify-playback.mjs` for live playback of the MDN examples. Add `--youtube --vimeo` to include the public provider demos. The check requires decoded frames and a playback clock past 0.5 seconds. An iframe load by itself never counts.
5. On the deployed app search for `solar eclipse videos`. Choose **Find videos on Wikimedia Commons**, open a small result, check **Source and license**, then press **Play video**. Back should restore the list and focus. Repeat with a direct YouTube link. No player should contact YouTube before **Load YouTube player**.
6. Open [MDN’s map documentation](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map). Expand **Links on this page** in Reader. Open a link with Enter and press **Back in browser**. Check the title, position, focus and tab count.

## Implementation

| Area | Files |
| --- | --- |
| Playback and recovery | `src/video.js`, `src/VideoView.jsx`, `src/RemoteControls.jsx` |
| Reader and navigation | `server/reader.js`, `src/reader-links.js`, `src/online.js`, `src/RemoteView.jsx`, `src/highlight.js` |
| Discovery and privacy | `src/video-search.js`, `src/WebResults.jsx`, `src/privacy.js` |
| Layout | `src/orbit-remote.css`, `src/web-results.css` |
| Tests | `server/reader.test.js`, `server/video.test.js`, `server/video-search.test.js`, `test/browser.test.js`, `scripts/mobile-audit.mjs`, `scripts/verify-playback.mjs` |

## Reader cost

We compared the original and updated HTML parsers on the same public response bodies in Node 24. Each figure is median CPU time on the calling thread across 21 runs after six warmups. Runs alternated between parsers. Network time and rendering are excluded. Small differences varied across trials.

| Document | Response bytes | Original | Updated | Paragraphs | Links added |
| --- | ---: | ---: | ---: | ---: | ---: |
| MDN Array.prototype.map | 179,355 | 7.04 ms | 8.87 ms | 79 | 20 |
| Hacker News | 33,245 | 3.57 ms | 3.85 ms | 63 | 20 |
| Wikipedia Solar eclipse | 890,368 | 49.73 ms | 47.90 ms | 90 | 20 |

All three sets of paragraphs matched the originals. The first Hacker News trial returned menu items first. Prioritizing multiword story titles placed actual headlines first while preserving their order.

## Limits

Search indexes have incomplete coverage. Network filtering, sign-in, rights restrictions, site embedding policies and missing codecs can prevent playback. Orbit keeps the original address available and does not proxy video streams, override access decisions or treat a loaded iframe as proof that the video played.

## Live checks on 29 December 2026

Vercel deployed application commit `8fa35f3` with release `8c0be704155412eb7ab8`. Eight live checks passed, including 64 static files totaling 30,986,391 bytes. The public search check returned 12 results. Hosted chat reported no configured provider. These search and playback paths do not use a hosted model.

| Check | Observed result |
| --- | --- |
| WebM and MP4 | Reader returned HTTP 200 and the correct MIME types for both public MDN samples. Chromium decoded 960×540 frames in each, advanced past 0.5 seconds and closed the player. |
| Commons discovery | Searches for solar eclipse, cat and Minecraft videos each returned six clips. A selected clip from each search streamed over HTTP 206 and advanced in Chromium. Back restored all three lists and their selected links. |
| YouTube | The official player displayed the demo name and 22:24 duration. The network refused connections to the video delivery hosts. Playback stayed at zero and the optional live check failed. |
| Vimeo | The public demo loaded its control panel, then displayed a rights error. Playback stayed at zero and the optional live check failed. |
| Reader | MDN, Hacker News and GitHub each returned 20 links. From MDN, Enter opened a second document in the same tab. Back restored the link list and focus. |
| Site recovery | Khan Academy returned no paragraphs. Choosing the site-name search returned 11 web results. The YouTube home form accepted a public search in Orbit and a pasted video link without creating an extra tab. |
| Installed app | One Chromium profile installed `562d835`, created a note and reloaded offline. After deployment its cache changed to the new release with all 61 shell entries, then reloaded offline with the note intact. Reconnection did not start a video. |

Provider counts and availability can change. The installations, searches and notes above use disposable browser profiles.
