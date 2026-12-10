import { defineConfig } from 'vite';
import turboChat from './api/turbo-chat.js';
import orbitMarket from './api/orbit-market.js';
import orbitWeb from './api/orbit-web.js';

function mountOrbitApis(server) {
  const endpoints = { '/api/turbo-chat': turboChat, '/api/orbit-market': orbitMarket, '/api/orbit-web': orbitWeb };
  for (const [route, handler] of Object.entries(endpoints)) {
    server.middlewares.use(route, (request, response) => {
      Promise.resolve(handler(request, response)).catch(() => {
        if (response.headersSent) {
          response.end();
        } else {
          response.statusCode = 500;
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify({ error: 'The requested service is temporarily unavailable.' }));
        }
      });
    });
  }
}

export default defineConfig({
  plugins: [{
    name: 'orbit-local-apis',
    configureServer: mountOrbitApis,
    configurePreviewServer: mountOrbitApis
  }]
});
