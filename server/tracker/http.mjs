import { exportCompanyHolds } from './company-holds.mjs';
import { TrackerError } from './model.mjs';
import { createProvider } from '../ai/provider.mjs';
import { runTask } from '../ai/tasks.mjs';
export const DEFAULT_LOCAL_PORT = 4317;

// The tracker only runs on loopback. These checks also block cross-origin browser writes and reads.
export function authorize(req, {localPort = DEFAULT_LOCAL_PORT} = {}) {
  const host = req.headers.host;
  const expected = `http://${host}`;
  if (![`127.0.0.1:${localPort}`, `localhost:${localPort}`].includes(host)) throw new TrackerError('Invalid local host.', 403);
  if (req.headers['x-tracker-client'] !== 'browser') throw new TrackerError('Use the tracker UI or the local tracker command.', 403);
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw new TrackerError('Same-origin access is required.', 403);
  if (req.method !== 'GET' && req.headers.origin !== expected) throw new TrackerError('Same-origin access is required.', 403);
}
export async function handle(req, res, service, options = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    authorize(req, options);
    const url = new URL(req.url, 'http://localhost');
    const ai = url.searchParams.get('ai');
    const provider = ai !== null ? (options.aiProvider ?? createProvider()) : null;
    let result;
    if (req.method === 'GET') {
      if (ai !== null) {
        if (ai !== 'status') throw new TrackerError('Unknown AI request.', 404);
        result = await provider.status();
      } else {
        if (url.searchParams.get('format') === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="job-tracker.csv"');
          res.end(await service.csv()); return;
        }
        if (url.searchParams.get('format') === 'holds') result = exportCompanyHolds();
        else if (url.searchParams.has('id')) result = await service.detail(url.searchParams.get('id'));
        else if (url.searchParams.has('view')) result = await service.view(url.searchParams.get('view'));
        else result = await service.list();
      }
    } else if (req.method === 'POST') {
      if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new TrackerError('Use application/json.', 415);
      let body = req.body;
      if (body === undefined) {
        let size = 0; const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (ai !== null ? 240e3 : 4e6)) throw new TrackerError('Request is too large.', 413);
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks).toString('utf8');
      }
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { throw new TrackerError('Invalid JSON.'); }
      }
      if (Buffer.byteLength(JSON.stringify(body) ?? '') > 4e6) throw new TrackerError('Request is too large.', 413);
      if (ai !== null && JSON.stringify(body).length > 60000) throw new TrackerError('AI input is too large.', 413);
      if (ai === null && body?.action === 'import-rows') throw new TrackerError('Use the local tracker command to import rows.', 403);
      result = ai !== null ? await runTask(ai, body, provider) : await service.mutate(body, 'browser');
    } else {
      res.setHeader('Allow', 'GET, POST');
      throw new TrackerError('Method not allowed.', 405);
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error.status ?? 500;
    res.setHeader('Content-Type', 'application/json');
    // Store errors can include row contents or file paths; do not return them.
    res.end(JSON.stringify({error: error.status ? error.message : 'Tracker request failed. Your change may not have completed; retry the same action before starting another.'}));
  }
}
