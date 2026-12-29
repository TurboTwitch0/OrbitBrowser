import { publicAddress } from './state.js';

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);

export function supportedVideoType(type) {
  return type === 'video/mp4' || type === 'video/webm' || type === 'video/ogg';
}

function startTime(url) {
  const hash = new URLSearchParams(url.hash.slice(1));
  const time = url.searchParams.get('start') ?? url.searchParams.get('t') ?? hash.get('t') ?? '';
  const parts = /^(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/i.exec(time);
  if (!parts) return 0;
  const seconds = Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0);
  return seconds < 86400 ? seconds : 0;
}

// Only the video identifier and a bounded time offset cross into the
// provider's official player. Never forward arbitrary embed parameters.
export function videoPlayer(value) {
  const url = publicAddress(value);
  if (!url) return null;
  const { hostname, pathname, searchParams } = url;
  const vimeo = hostname === 'vimeo.com' || hostname === 'www.vimeo.com';
  if (vimeo || hostname === 'player.vimeo.com') {
    const path = vimeo ? /^\/([1-9]\d{0,11})\/?$/ : /^\/video\/([1-9]\d{0,11})\/?$/;
    const id = path.exec(pathname)?.[1];
    if (!id || searchParams.has('h')) return null;
    return { name: 'Vimeo', src: 'https://player.vimeo.com/video/' + id + '?dnt=1' };
  }
  let id;
  if (hostname === 'youtu.be') {
    id = /^\/([^/]+)\/?$/.exec(pathname)?.[1];
  } else if (embedHosts.has(hostname)) {
    id = /^\/embed\/([^/]+)\/?$/.exec(pathname)?.[1];
  } else if (youtubeHosts.has(hostname)) {
    if (pathname === '/watch' && searchParams.getAll('v').length === 1) id = searchParams.get('v');
    else id = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(pathname)?.[1];
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const player = new URL('https://www.youtube-nocookie.com/embed/' + id);
  player.searchParams.set('playsinline', '1');
  const seconds = startTime(url);
  if (seconds) player.searchParams.set('start', String(seconds));
  return { name: 'YouTube', src: player.href };
}
