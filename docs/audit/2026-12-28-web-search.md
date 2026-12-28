# Orbit web search · December 28, 2026

## What broke

On the live [starting build](https://github.com/TurboTwitch0/OrbitBrowser/commit/f205870), ordinary searches depended on a reference answer. Four of eight searches stopped at a rate limit without showing a page. Three more offered partial encyclopedia answers. A weather query produced a limitation notice. Google, YouTube and GitHub returned public text, but Orbit displayed an embedding error instead. The source address field accepted only URLs.

## What changed

- The Home and command fields now send ordinary public queries to Orbit’s web results view. The source address field accepts another query or a public HTTPS address. Explicit workspace searches, local tools and private AI prompts keep their own routes.
- The same-origin `/api/orbit-search` endpoint accepts a single public query. It uses Mwmbl with a bounded Wiby fallback for missing results or temporary service trouble. It respects access restrictions and rate limits. It checks content type, size, link protocol, public addresses and relevance. Titles and snippets render as text. Related code lives in `api/orbit-search.js`, `src/search-request.js` and `src/web-search.js`.
- `src/intent.js` separates current topics from private requests. A price question keeps “gold” intact even with “Good morning” in the workspace. A forecast query no longer treats “Ukraine” as a match for “rain”. Check the linked page for a dated price or forecast. Orbit requests no device location.
- `src/WebResults.jsx` and `src/RemoteView.jsx` keep the results, position and focus for Back. A failed, cancelled or empty refresh preserves earlier links. A result opens in the sandbox when permitted. Otherwise Orbit can show readable text, a clearly labeled site description or an excerpt, with a link to the original. Orbit does not override the site’s policies.
- `src/App.jsx` and `src/browser-tabs.js` retain the offline status of a new query through a reload. Users can open a matching saved passage before explicitly retrying. Saved matches follow changes from a second window. When Firefox silently changed its connection flag after an offline reload, the banner and search controls disagreed with the browser. `src/mobile.js` rechecks the local flag while visible and offline, without probing the network.

## Production observations

Vercel published [2cb43db](https://github.com/TurboTwitch0/OrbitBrowser/commit/2cb43db) to [Orbit](https://orbitcloudbrowser.vercel.app/) through GitHub `main`. The live entry `/assets/index-BHaf8m_Y.js`, release `1d3e36305688c1156106`, manifest and service worker matched the clean build. One check during deployment caught the previous asset list and the new version being served together. The complete rerun passed all eight production smoke checks, including validation of 64 files totaling 30,966,451 bytes. Hosted AI reported no configured provider. Web results worked independently.

In the main set of 17 live queries, isolated Chromium sessions alternated between the Home field at 390 × 844 and the command field at 1280 × 800. The runs used real services. Counts can change as indexes update.

| Search | Before | Web links after |
| --- | --- | ---: |
| youtube | Partial reference answer | 12 |
| roblox | Partial reference answer | 12 |
| pizza near me | Rate limit | 12 |
| best running shoes under $100 | Rate limit | 7 |
| Minecraft videos | Rate limit | 11 |
| how to fix a bike chain | Rate limit | 2 |
| weather in London | No forecast source | 7 |
| Photosynthesis | Partial reference answer | 12 |

Nine further searches returned links for the latest World Cup, rain in Texas, AI news, a nearby supermarket, Walmart hours, the price of gold, women’s shoes, `東京都` and `receta de paella`. A made-up string returned zero links. Orbit kept the query and offered Retry and two external engines.

Four more queries used the command field on `/orbitbrowser/`, `/#turbo-search` and `/#turbo-ai`. “Solar panels”, “Minecraft”, “guitar lessons” and “public libraries” each returned 12 links and triggered one search request. Across the two groups, all 21 ordinary searches returned links. Firefox and mobile WebKit also ran “solar panels” and “Minecraft” in sequence, then navigated Back. Both engines displayed 12 distinct HTTPS destinations per query and reused the first list without issuing a third request.

The bike repair link opened the actual Bikepacking article inside Orbit. The test read the article heading, returned to the results, summarized them locally, resumed the pane, searched for women’s shoes, and used Back and Forward. History navigation and the summary triggered no additional Orbit requests. The summary uses search titles and excerpts. It makes no claim to have read the linked pages.

Google and YouTube showed labeled descriptions, GitHub showed Reader text and Wikipedia loaded interactively. The YouTube shortcut and the site’s search form requested the correct external URLs. The test network returned `ERR_TUNNEL_CONNECTION_FAILED` on both external YouTube navigations, so playback was not verified.

A follow-up tested eight more direct addresses. Roblox showed a description. Bing, DuckDuckGo, Spotify and CrazyGames returned page text. Reddit refused the automated reader, Khan Academy returned no readable text with embedding blocked, and the Minecraft reader request timed out. Orbit now offers an explicit name search on recognized homepages during loading and in the recovery view. It uses the known site name, never the page title or query string. On the live release, choosing this action for Minecraft, Khan Academy and Reddit returned 12 links each. For links opened from results, an excerpt can be read during loading and kept after pressing Stop.

An additional live test disconnected Chromium after 12 results appeared. Resubmitting the same term kept all 12 instead of losing them. A second query made no request until Retry. Back restored the previous list. A separate installed production profile reloaded offline and reopened a matching saved passage. Reconnecting and reloading did not submit the query.

## When the primary search provider fails

For “astronomy”, a local browser test supplied an HTTP 503 in place of the first provider response. Orbit’s real server handler then requested Wiby and returned seven distinct HTTPS destinations to the phone. The first trial showed escaped punctuation in Wiby titles and excerpts. [The corrected handler](https://github.com/TurboTwitch0/OrbitBrowser/commit/fbb8dc6) decodes complete HTML entities once, normalizes the display text and leaves each original address intact. Repeating the experiment returned seven links with readable punctuation. The decoder was already in the lockfile through `htmlparser2`. It is now declared directly for the server.

## Search destinations across windows

The first full Chromium run on `2cb43db` passed 191 of 192 tests. A reload sometimes opened an earlier note. Repeating an edit after opening the “Little observations” journal in another window showed that a background sidebar refresh had overwritten both `orbit.tabs` and `orbit.navigation`. This also happened on production. The contents of the journal and the note remained intact.

[The follow-up fix](https://github.com/TurboTwitch0/OrbitBrowser/commit/b35463e) writes shared navigation only when moving to another note. Refreshing a title or folder still updates the sidebar. The new regression verifies the two storage keys and the actual page after reload. The same two-window sequence passed with the production build in isolated Chromium, Firefox and WebKit sessions. On the live site, `fbb8dc6` restored the journal and kept the updated title. Neither action generated an HTTP POST.

At 05:32 UTC, GitHub `main` and the production version endpoint matched `fbb8dc6`. All eight live checks passed. Release `52fb0a249d6b1d6eff73` served `/assets/index-BgeEHHx9.js`. The service worker, manifest and 64 verified files (30,966,456 bytes) matched the clean build. A new profile installed the public release, disconnected, reloaded and read a saved match without a network request. Repeated queries retained 12 earlier links through a lost connection.

## Verification

| Check | Outcome |
| --- | --- |
| Unit tests | 594 passed |
| Browser tests on the final client | 193 passed, zero failures and zero skips |
| Search and navigation after clean install | 18 passed |
| Search and service tests after decoding fix | 21 passed |
| Layouts including 320 px, short landscape and keyboard heights | 175 passed at 16 sizes |
| Service worker updates | 19 passed |
| Installed app, saved articles and offline reload | Passed in Chromium, Firefox and WebKit |
| Intelligence, reliability and grounded references | 297/297, 94/94 and 20/20 |
| Dependency audit | Zero reported vulnerabilities |

The browser suite ran on `b35463e`. The server fix in `fbb8dc6` left the client entry, manifest and service worker byte-for-byte identical. The 18 focused Chromium checks ran again after that server change. An ordinary `npm ci` in a separate checkout failed while getting an optional server CUDA binary. The documented CPU setup installed all 93 packages and built the application.

The on-device search benchmark used 36 queries against 980 tabs and 1,068,054 characters per run. The benchmark reported zero unexpected misses. Four paired rounds alternated the order of the original build and the web search release on one CPU core. The browser suite ran concurrently. These timings vary with load and do not establish a speed improvement.

| Median of four local runs | Original `f205870` | Search `2cb43db` |
| --- | ---: | ---: |
| Median search | 20.16 ms | 20.85 ms |
| Average suggestions | 19.66 ms | 21.39 ms |
| Typing, 95th percentile | 25.55 ms | 21.88 ms |

On production, the three searches in the article walkthrough took 1,631 ms, 1,039 ms and 384 ms from filling the search field to visible links. These were separate live lookups in one phone session. They include network time.

## Reproduce

Use Node 24 and install the locked dependencies and Playwright browsers. The browser suite uses fixed index responses so network outages, empty results, interrupted requests and delays can be tested reliably. The live smoke test contacts public services.

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci
npx playwright install --with-deps chromium firefox webkit
npm test
npm run test:browser
npm run build
node scripts/verify-updates.mjs
for engine in chromium firefox webkit; do
  ORBIT_TEST_BROWSER="$engine" node scripts/verify-offline.mjs
done
ORBIT_SEARCH_SHOTS=/tmp/orbit-search-screens ORBIT_AUDIT_OUT=/tmp/orbit-layout.json node scripts/mobile-audit.mjs
npm run test:search-bench -- --out /tmp/orbit-search.json
ORBIT_EXPECTED_COMMIT="$(git rev-parse HEAD)" ORBIT_VERIFY_ASSETS=1 npm run test:live
```

The live command expects the checkout that Vercel currently serves. A new index lookup requires connectivity and a matching page. Some sites restrict embedding, automated readers, unauthenticated visitors or regional access. Use **Open site** for the original interactive experience.
