import catalog from './turbo-catalog.json' with { type: 'json' };

export const TURBO_UNIVERSE_URL = 'https://turbouniverse.vercel.app/';
export const TURBO_CATALOG_PROVENANCE = Object.freeze(catalog.provenance);

function externalRecord(record) {
  const url = new URL(record.url);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error(`Invalid catalog URL for ${record.id}`);
  }
  return Object.freeze({
    ...record,
    url: url.href,
    status: record.status || 'link-only',
    connectorState: 'link-only',
    tags: Object.freeze([record.category, record.type]),
  });
}

// Preserve the complete pinned TurboUniverse collection and its stable record IDs.
// A catalog link does not establish a connected account or working third-party API.
export const TURBO_APPS = Object.freeze(catalog.projects.map(externalRecord));

// Independent services remain separate from the creator's canonical collection.
export const EXTERNAL_APPS = Object.freeze(catalog.externalApps.map(externalRecord));
export const PROMETAI = EXTERNAL_APPS.find(app => app.id === 'prometai');
export const TURBO_AI_DESTINATIONS = Object.freeze(catalog.aiDestinations.map(externalRecord));
export const TURBO_AI_STUDIO = TURBO_AI_DESTINATIONS.find(app => app.id === 'turbouniverse-ai-studio');
