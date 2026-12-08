import { get } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';

const product = 'job-hunt-kit-watcher';
const userAgent = product + '/1.0';
const minInterval = 1500;
const maxResponseBytes = 15 * 1024 * 1024;
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pathMatches(rule, path) {
  const end = rule.endsWith('$');
  const pieces = (end ? rule.slice(0, -1) : rule).split('*').map(escapeRegex);
  return new RegExp('^' + pieces.join('.*') + (end ? '$' : '')).test(path);
}

export function allowedByRobots(robots, path) {
  const groups = [];
  let group = {agents: [], rules: []};
  for (const line of robots.split(/\r?\n/)) {
    const match = line.split('#')[0].match(/^\s*([\w-]+):\s*(.*?)\s*$/);
    if (!match) continue;
    const [, field, value] = match;
    const key = field.toLowerCase();
    if (key === 'user-agent') {
      if (group.rules.length) group = {agents: [], rules: []};
      if (!group.agents.length) groups.push(group);
      group.agents.push(value.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && group.agents.length) {
      group.rules.push({allow: key === 'allow', path: value});
    }
  }
  const specific = groups.filter(({agents}) => agents.includes(product));
  const selected = specific.length ? specific : groups.filter(({agents}) => agents.includes('*'));
  let longest = 0, allowed = true;
  for (const rule of selected.flatMap(({rules}) => rules)) {
    const length = rule.path.replace(/[*$]/g, '').length;
    if (!length || length < longest || !pathMatches(rule.path, path)) continue;
    allowed = length === longest ? allowed || rule.allow : rule.allow;
    longest = length;
  }
  return allowed;
}

function request(url, accept) {
  return new Promise((resolve, reject) => {
    // Use a direct connection with no ambient proxy, cookie jar or redirects.
    get(url, {agent: false, headers: {'User-Agent': userAgent, Accept: accept}, signal: AbortSignal.timeout(15000)}, response => {
      const status = response.statusCode;
      if (status !== 200) {
        response.resume();
        resolve({status, body: ''});
        return;
      }
      let bytes = 0;
      const chunks = [];
      response.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxResponseBytes) response.destroy(new Error('Response exceeded the capture limit.'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({status, body: Buffer.concat(chunks).toString('utf8')}));
    }).on('error', reject);
  });
}

export function createWatchReader(send = request) {
  const lastRequests = new Map(), robotsFiles = new Map();
  async function read(url, accept) {
    const wait = (lastRequests.get(url.hostname) ?? 0) + minInterval - Date.now();
    if (wait > 0) await delay(wait);
    lastRequests.set(url.hostname, Date.now());
    const {status, body} = await send(url, accept);
    if ([403, 429].includes(status)) throw new Error('HTTP ' + status + ' from ' + url.hostname + '.');
    if (status === 200 && /^(?:\s*<!doctype html|\s*<html\b)/i.test(body)) {
      throw new Error('Unexpected HTML or an access challenge from ' + url.hostname + '.');
    }
    return {status, body};
  }
  return async value => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('The source URL must use HTTPS without credentials.');
    if (!robotsFiles.has(url.origin)) {
      const {status, body} = await read(new URL('/robots.txt', url), 'text/plain');
      if (![200, 404, 410].includes(status)) throw new Error('robots.txt returned HTTP ' + status + '.');
      robotsFiles.set(url.origin, body);
    }
    if (!allowedByRobots(robotsFiles.get(url.origin), url.pathname + url.search)) throw new Error('robots.txt disallows ' + url.pathname + '.');
    const {status, body} = await read(url, 'application/json');
    if (status !== 200) throw new Error('HTTP ' + status + ' from ' + url.hostname + '.');
    try { return JSON.parse(body); }
    catch { throw new Error('Expected JSON from ' + url.hostname + '.'); }
  };
}
