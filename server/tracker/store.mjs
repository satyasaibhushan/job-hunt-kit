import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { repoRoot } from '../profile.mjs';
import { TrackerError } from './model.mjs';

// One JSON file holds jobs, idempotent request results and the event log.
// Writers take an exclusive lockfile, re-read the file, and replace it with an atomic rename,
// so the local server and the CLI can write at the same time. Readers never see a partial file.
export const defaultStoreFile = () => path.resolve(repoRoot, process.env.TRACKER_STORE || 'data/jobs.json');
const emptyState = () => ({format: 1, jobs: [], requests: {}, events: [], nextEventId: 1});

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export function openStore(file = defaultStoreFile(), {lockTimeoutMs = 10000, staleLockMs = 30000} = {}) {
  const lockFile = `${file}.lock`;
  let cache = null;

  async function load() {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return emptyState();
      throw new TrackerError('The tracker store could not be read. Check data/jobs.json.', 500);
    }
  }

  // Reads reuse the parsed file until a write replaces it (rename gives the file a new inode).
  async function read() {
    let info;
    try { info = await stat(file); } catch (error) {
      if (error.code === 'ENOENT') return emptyState();
      throw error;
    }
    const key = `${info.ino}:${info.size}:${info.mtimeMs}`;
    if (cache?.key !== key) cache = {key, state: await load()};
    return cache.state;
  }

  async function lockIsStale() {
    try {
      const [text, info] = await Promise.all([readFile(lockFile, 'utf8'), stat(lockFile)]);
      const pid = Number.parseInt(text, 10);
      if (Number.isInteger(pid) && pid > 0 && !processAlive(pid)) return true;
      return Date.now() - info.mtimeMs > staleLockMs;
    } catch (error) {
      return error.code === 'ENOENT' ? false : true;
    }
  }

  async function acquire() {
    await mkdir(path.dirname(file), {recursive: true});
    const deadline = Date.now() + lockTimeoutMs;
    for (let attempt = 0; ; attempt++) {
      try {
        const handle = await open(lockFile, 'wx');
        await handle.writeFile(`${process.pid}\n`);
        await handle.close();
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      // A writer that crashed leaves its lock behind; its process is gone or the lock outlived any real write.
      if (await lockIsStale()) { await rm(lockFile, {force: true}); continue; }
      if (Date.now() > deadline) throw new TrackerError('The tracker store is busy. Retry the same command.', 503);
      await delay(Math.min(5 + attempt * 5, 50));
    }
  }

  async function write(state) {
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(JSON.stringify(state));
      await handle.sync();
    } finally { await handle.close(); }
    try { await rename(temp, file); }
    catch (error) { await rm(temp, {force: true}); throw error; }
  }

  // Runs fn against a fresh copy of the state under the lock. The file changes only if fn returns
  // and did not call skipWrite (a replayed request has nothing new to save).
  async function transaction(fn) {
    await acquire();
    try {
      const state = await load();
      let changed = true;
      const result = await fn(state, () => { changed = false; });
      if (changed) await write(state);
      return result;
    } finally { await rm(lockFile, {force: true}); }
  }

  return {file, read, transaction};
}
