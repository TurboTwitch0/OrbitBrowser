# Orbit website browsing audit

21 December 2026 · Reader build in this chat

This audit covers Orbit's source browser: opening a public website, tab history,
Reader View, the embedded web view, recovery when a site fails, and restoration
after a reload or crash. It does not cover Orbit's own workspace pages.

## How the check ran

`node scripts/check-browsing.mjs` requests 20 public websites through
`server/reader.js`, one at a time, with a 20-second limit. It records the final
address, paragraph count, characters, frame policy, JavaScript-only flag and the
error reason. A failed connection is tried twice. Raw output is in
[website-browsing.json](website-browsing.json). The check ran from this VM
against the live internet, not a mock.

The embedded view cannot be judged from headers alone. When a site sends
`X-Frame-Options` or a `frame-ancestors` policy, Orbit reports the block and does
not mount an iframe. When no such header is present, the page is allowed to
load, but the site's own scripts, cookies or sign-in can still make it unusable.

## Results

`Reader` means public text arrived. `Embed` means the site sent no frame-blocking
header. `External` always works through the address link.

| Website | Reader | Embed | Result |
| --- | --- | --- | --- |
| example.com | Yes · 1 paragraph · 156 chars | Allowed | Plain page read in 48 ms |
| en.wikipedia.org/wiki/Photosynthesis | Yes · 90 paragraphs · 28,513 chars | Allowed | Full article prose |
| developer.mozilla.org (Array.map) | Yes · 79 · 8,502 | Blocked | Reference text read |
| doc.rust-lang.org/book | Yes · 7 · 942 | Allowed | Short chapter |
| gnu.org/software/bash/manual | Yes · 90 · 10,621 | Blocked | Slow origin; see below |
| news.ycombinator.com | Yes · 63 · 3,682 | Blocked | Link index |
| bbc.com/news | Yes · 74 · 6,124 | Blocked | Homepage text |
| nytimes.com | Yes · 85 · 4,928 | Blocked | Homepage text; article paywalls remain |
| github.com/react/react | Yes · 72 · 3,810 | Blocked | Redirected from facebook/react |
| google.com | Yes · 2 · 66 | Blocked | No-JS page holds only menu text |
| x.com | No · JavaScript-only | Blocked | 0 paragraphs; app shell |
| reddit.com | No · HTTP 403 | — | Site refuses automated reading |
| stackoverflow.com (question) | No · HTTP 403 | — | Site refuses automated reading |
| arxiv.org/abs/1706.03762 | Yes · 83 · 4,060 | Blocked | Abstract and sections |
| nature.com | Yes · 90 · 5,710 | Blocked | Homepage after a cookie redirect |
| iana.org/domains/reserved | Yes · 23 · 1,792 | Blocked | Reference page |
| w3.org | Yes · 26 · 2,328 | Blocked (`frame-ancestors`) | Homepage |
| python.org | Yes · 33 · 2,141 | Blocked | Homepage |
| medium.com | No · HTTP 403 | — | Site refuses automated reading |
| archive.org | No · JavaScript-only | Allowed | 0 paragraphs; app shell |

17 of 20 pages returned public text. The 3 failures are access decisions, not
Orbit errors:

- Reddit, Stack Overflow and Medium answer with 403. Orbit shows "This page needs
  sign-in or blocks automated reading. Open it on your device instead." It does
  not send another request, change a user agent, or work around a CAPTCHA.
- x.com and archive.org send only a script shell and a `<noscript>` notice.
  Reader cannot run scripts, so it reports "This page builds its text with
  JavaScript". The embedded view stays available and the external link is shown.

All embedded views are sandboxed and send no referrer. Orbit never sends cookies,
credentials or a captured CAPTCHA answer. Sign-in pages stay on the site and can
only be completed in a real browser tab on the visitor's device.

## Reproducible failures and causes

**A table-of-contents class hid a whole page.** The first version of the new
contents filter matched `toc` inside MediaWiki's `vector-feature-toc` class on the
`<html>` element. All text was discarded. The filter now matches whole class
tokens only. A regression test uses the MediaWiki class and Wikipedia returns 90
paragraphs again (28,513 characters).

**Generated tables of contents used up the 90-paragraph budget.** The GNU Bash
manual filled the whole Reader with 121 table-of-contents links and stopped at
2,981 characters, before the first chapter. Makeinfo regions (`region-contents`,
`toc-numbered-mark`, `nav-panel`) are now skipped. The same page now starts at
"Bash Features" and returns about 10,600–12,200 characters. A test with 120
contents links confirms the prose is kept.

**The GNU manual timed out and reset.** The origin took 12.1–14.0 seconds for a
197 KB page, and sometimes reset the connection during the body. Orbit now accepts
gzip, deflate and Brotli responses, waits 18 seconds for the first page, 19
seconds at the API and 21 seconds in the browser, and reports a reset as "The
site closed the connection before it sent the page. Try again." The manual passed
on the next run (12.7 s). The remaining flakiness is on the origin; the Retry
button repeats the request.

**Redirects lost their final address.** Reader followed redirects, but the tab
kept the first address. GitHub's `facebook/react` moved to `react/react` and the
address bar did not change. The reader now returns the final address and a
redirect notice. **Open the final address** adds one history entry, so Back
returns to the address that was typed. Redirect loops, missing `Location`
headers, insecure `http` targets and too many hops each have a separate message.

**Compressed pages looked like unsupported files.** Some servers ignore
`Accept-Encoding: identity` and send gzip anyway. Gzip, deflate and Brotli are
now decoded under the same 1.2 MB limit. A damaged stream says the compressed page
was damaged instead of failing with a raw `Z_DATA_ERROR`.

**Pages that need JavaScript looked empty.** A page with no prose but an app shell
now carries `requiresJavaScript`. Reader explains that it cannot run scripts and
offers the web page and the original. archive.org and x.com are covered by this.

**Repeated requests.** Opening a URL that is already in the tab focuses that tab.
Two mounts that ask for the same address at the same time now share one request;
the request stops only after every caller has cancelled. A normal tab open still
checks the site again, and an explicit retry bypasses the short Wikipedia
citation cache.

**Tab restoration after a crash.** The dock already stored tabs, history and view
positions. A trimmed 24-entry history could point at the wrong entry after a
restore because the current index was not shifted with the trim. It is now
shifted, and invalid entries keep their neighbours in order. A unit test covers
30 entries and an invalid URL.

## What the browser shows now

- **Loading:** the site name, a busy announcement and a **Stop loading** button.
  Switching view or tab cancels the request.
- **Request failure:** the cause in plain words, then Retry, Reader View,
  **Try embedded page**, Summarize with Turbo AI, Open Externally and Close.
  The embedded page is tried only when the visitor asks, so a failed text check
  never opens an unverified page by itself.
- **Frame refusal:** a clear statement that the site blocks embedding, with the
  public text, summary and external options.
- **Redirect:** the final host and one button to move the tab there.
- **Offline:** "You are offline. Reconnect, or read a saved copy in Reader View."
  A saved offline copy opens without a request. A network reset has its own text.
- **Reader:** unchanged layout, find-in-page, reading progress, highlights and
  offline copy. A shortened page says so.

## Checks run

- `npm test`: **324 pass, 0 fail**, including the new browsing tests (compression,
  status mapping, redirect errors, JavaScript detection, exact TOC matching, tab
  history trim).
- `npm run build`: success.
- Browser suite: 114 tests, **112 pass, 2 fail**. The new redirect and
  explicit-embed tests pass. Two existing failures remain: the known stalled
  Standard worker timeout, and an instant-action label check that expects
  "git status" but receives "Show changed and untracked files". The label check
  fails the same way when all six changed source files are restored to HEAD. The
  Canvas test passed when rerun alone.
- Live website check: 17 of 20 as in the table above.

I viewed a local Chromium screenshot of the redirect notice and the Reader at
1280 × 800 with a mocked response. The notice sits above the page, the address
bar keeps the typed address, and the Reader controls stay in place. I did not view
the recovery panel, the loading state, the Stop loading button or the phone
layout by eye. The browser tests exercise those states but do not judge spacing,
colour or font rendering.
