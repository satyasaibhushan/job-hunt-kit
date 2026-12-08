import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tracker } from '../../server/tracker/service.mjs';
import { DEFAULT_LOCAL_PORT, handle } from '../../server/tracker/http.mjs';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)), process.env.DIST_DIR ?? 'dist');
// The listener port is also the tracker's loopback Host check.
const localPort = Number(process.env.TRACKER_PORT ?? DEFAULT_LOCAL_PORT);
const service = tracker();
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.woff2': 'font/woff2', '.json': 'application/json', '.csv': 'text/csv', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'};
createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  if (name === '/api/tracker') return handle(req, res, service, {localPort});
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + '/')) {res.writeHead(403); res.end(); return;}
  try {res.setHeader('Content-Type', types[path.extname(file)] ?? 'text/plain'); res.end(await readFile(file));}
  catch {res.writeHead(404); res.end('Not found');}
}).listen(localPort, '127.0.0.1', () => console.log(`Job tracker: http://127.0.0.1:${localPort}/tracker.html`));
