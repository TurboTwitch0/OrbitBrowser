import React, { useState } from 'react';
import { icon } from './icons.js';

export function Icon({ name, size = 16 }) {
  return <span className="orbit-remote-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(name, size) }} />;
}

export function CopyLink({ href }) {
  const [result, setResult] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setResult('Copied');
    } catch {
      setResult('manual');
    }
  }
  if (result === 'manual') return <input aria-label="Select and copy link" readOnly value={href}
    autoFocus onFocus={event => event.target.select()} onClick={event => event.target.select()} />;
  return <button type="button" onClick={copy}>
    <Icon name={result ? 'check' : 'copy'} /><span aria-live="polite">{result || 'Copy link'}</span>
  </button>;
}
