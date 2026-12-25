import { readPublicPage, ReaderError } from '../server/reader.js';
import { publicPost, sendJSON } from '../server/requests.js';

export const config = { api: { bodyParser: { sizeLimit: '8kb' } } };

export default publicPost(async (body, response, options) => {
  if (Object.keys(body).length !== 1 || typeof body.url !== 'string') {
    return sendJSON(response, 400, { error: 'Enter a public HTTPS website address.' });
  }
  try {
    const page = await readPublicPage(body.url, options);
    sendJSON(response, 200, page);
  } catch (error) {
    if (!(error instanceof ReaderError)) throw error;
    sendJSON(response, error.status, { error: error.message, reason: error.reason });
  }
}, { timeout: 19000 });
