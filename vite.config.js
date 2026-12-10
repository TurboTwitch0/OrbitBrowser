import { defineConfig } from 'vite';
import turboChat from './api/turbo-chat.js';

function mountTurboChat(server) {
  server.middlewares.use('/api/turbo-chat', (request, response) => {
    Promise.resolve(turboChat(request, response)).catch(() => {
      if (response.headersSent) {
        response.end();
      } else {
        response.statusCode = 500;
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify({ error: 'Online AI is temporarily unavailable.' }));
      }
    });
  });
}

export default defineConfig({
  plugins: [{
    name: 'orbit-local-turbo-chat',
    configureServer: mountTurboChat,
    configurePreviewServer: mountTurboChat
  }]
});
