import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CopyLink, Icon } from './RemoteControls.jsx';
import { featureEnabled } from './privacy.js';
import { commonsCredits } from './video-search.js';

function FilePlayer({ url, title, onStatus }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const video = ref.current;
    let closed = false;
    video.src = url;
    video.play().catch(error => {
      if (!closed && error.name !== 'AbortError') onStatus(error.name === 'NotAllowedError' ? 'paused' : 'failed');
    });
    return () => {
      closed = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, onStatus]);
  return <video ref={ref} controls playsInline crossOrigin="anonymous" preload="none" aria-label={title}
    onPlaying={() => onStatus('playing')} onWaiting={() => onStatus('loading')}
    onPause={() => { if (!ref.current?.error) onStatus('paused'); }} onEnded={() => onStatus('ended')}
    onError={() => onStatus('failed')} />;
}

function accessMessage() {
  if (!featureEnabled('reader')) return 'Reader page fetch is off in Privacy Center. Turn it on to load media here.';
  if (navigator.onLine === false) return 'Reconnect to load the video. You can still copy its link.';
  return '';
}

// The frame's load event cannot confirm playback or even rule out an error
// document. Only the native player reports playback state to this page.
export function VideoView({ source, entry, player, file, onRead }) {
  const [disabled, setDisabled] = useState(accessMessage);
  const [status, setStatus] = useState('idle');
  const [attempt, setAttempt] = useState(0);
  const view = useRef(null);
  const keyboard = useRef(false);
  const active = !disabled && status !== 'idle' && status !== 'failed';
  const host = new URL(file?.url || source.href).hostname.replace(/^www\./, '');
  const credits = file && commonsCredits(file.url);
  const title = entry.title && entry.title !== source.hostname ? entry.title :
    player ? player.name + ' video' : decodeName(new URL(file.url).pathname);
  const provider = player?.name || host;
  const action = player ? 'Load ' + provider + ' player' : 'Play video';
  const destination = player ? 'Open on ' + provider : 'Open original';
  useEffect(() => {
    function sync() {
      const reason = accessMessage();
      if (reason) setStatus('idle');
      setDisabled(reason);
    }
    const events = ['online', 'offline', 'orbit:connection-change', 'orbit:privacy-change', 'storage'];
    events.forEach(name => window.addEventListener(name, sync));
    return () => events.forEach(name => window.removeEventListener(name, sync));
  }, []);
  useEffect(() => {
    if (status !== 'loading') return;
    const timer = setTimeout(() => setStatus('slow'), 12000);
    return () => clearTimeout(timer);
  }, [status, attempt]);
  useLayoutEffect(() => {
    if (!attempt || disabled) return;
    // Retry and Close can be below the player on short screens. Reveal the
    // new control and keep keyboard focus when its predecessor is removed.
    view.current.scrollTop = 0;
    if (keyboard.current) {
      const control = view.current.querySelector(active ? 'iframe, video' : '.orbit-video-play');
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: 'nearest' });
      keyboard.current = false;
    }
  }, [active, attempt, disabled]);
  function load(event) {
    const reason = accessMessage();
    if (reason) { setDisabled(reason); return; }
    keyboard.current = event.detail === 0;
    setAttempt(count => count + 1);
    setStatus('loading');
  }
  function close(event) {
    keyboard.current = event.detail === 0;
    setStatus('idle');
  }
  const message = disabled || ({
    idle: player ? 'Loading the player connects to ' + provider + ' and shares Orbit’s domain.'
      : 'Play directly from ' + host + ' using your browser’s video controls.',
    loading: player ? 'Loading the player…' : 'Buffering video…',
    slow: 'This is taking longer than usual. Retry or open the original.',
    frame: 'Use the player controls. If playback stalls or is restricted, open on ' + provider + '.',
    failed: 'The player could not start. Retry or open the original to watch there.',
    paused: 'Press play to continue.',
    ended: 'Video ended.',
  })[status];
  return <section ref={view} className="orbit-video" aria-label="Video viewer">
    <div className="orbit-video-inner">
      {active ? <div className="orbit-video-screen" key={attempt}>
        {player ? <iframe className="orbit-media-frame" title={provider + ' player'} src={player.src}
          sandbox="allow-scripts allow-same-origin" referrerPolicy="strict-origin" allowFullScreen
          allow="encrypted-media; picture-in-picture; camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'"
          onLoad={() => setStatus('frame')} onError={() => setStatus('failed')} /> :
          <FilePlayer url={file.url} title={title} onStatus={setStatus} />}
      </div> : <div className="orbit-video-cover">
        <span className="orbit-video-mark"><Icon name="play" size={40} /></span>
        <p>{file ? file.mediaType.slice(6).toUpperCase() + ' · ' + host : host}</p>
        <h2 dir="auto">{title}</h2>
        <button type="button" className="orbit-video-play" onClick={load} disabled={Boolean(disabled)}>
          <Icon name={status === 'failed' ? 'refresh' : 'play'} /> {status === 'failed' ? 'Retry player' : action}
        </button>
      </div>}
      <div className="orbit-video-details">
        {active && <h2 dir="auto">{title}</h2>}
        <p role="status">{message}</p>
        <div className="orbit-video-actions">
          <a href={source.href} target="_blank" rel="noopener noreferrer"><Icon name="diagonal" /> {destination}</a>
          {credits && <a href={credits} target="_blank" rel="noopener noreferrer"><Icon name="diagonal" /> Source and license</a>}
          {active && <>
            <button type="button" onClick={load}><Icon name="refresh" /> Retry player</button>
            <button type="button" onClick={close}><Icon name="close" /> Close player</button>
          </>}
          <CopyLink href={source.href} />
          {onRead && <button type="button" onClick={onRead}><Icon name="note" /> Reader</button>}
        </div>
        {entry.excerpt && <p dir="auto" className="orbit-video-excerpt">{entry.excerpt}</p>}
      </div>
    </div>
  </section>;
}

function decodeName(path) {
  try { return decodeURIComponent(path.split('/').at(-1)).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 150) || 'Video'; }
  catch { return 'Video'; }
}
