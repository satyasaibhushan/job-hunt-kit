import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { screeningProfile } from '../profile.mjs';
import { companyHoldScope, isCompanyHold, validateCompanyHoldScope, validateCompanyHoldUpdate } from './company-holds.mjs';
import { blankJob, exportCsv, importCsv, importRows, trackerToday, stages, TrackerError, validatePatch, viewJob } from './model.mjs';
import { scopeOf, scopes, slimJob, slimRow } from './scope.mjs';
import { openStore } from './store.mjs';
// Timeline is an array, so compare values structurally; everything else is a scalar.
const same = (a, b) => a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));
const byCreated = (a, b) => a.created_at.localeCompare(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byUpdatedDesc = (a, b) => b.updated_at.localeCompare(a.updated_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export function tracker(store = openStore()) {
  async function list() {
    const {jobs} = await store.read();
    return {jobs: [...jobs].sort(byCreated).map(viewJob), stages};
  }
  // Split by scope so the research backlog loads on demand.
  async function view(scope) {
    if (!scopes.includes(scope)) throw new TrackerError('Unknown view. Use pipeline or research.');
    const {jobs} = await store.read();
    const today = trackerToday();
    const profile = screeningProfile();
    const result = {view: scope, jobs: jobs.filter(row => scopeOf(row.data) === scope).sort(byUpdatedDesc).map(row => slimJob(slimRow(row), today, profile)), stages};
    if (scope === 'research') return result;
    const queues = {};
    for (const row of jobs) {
      if (scopeOf(row.data) !== 'research') continue;
      const queue = row.data.queue ?? '';
      queues[queue] = (queues[queue] ?? 0) + 1;
    }
    const sorted = Object.keys(queues).sort();
    result.research = {total: sorted.reduce((sum, queue) => sum + queues[queue], 0), queues: Object.fromEntries(sorted.map(queue => [queue, queues[queue]]))};
    return result;
  }
  async function detail(id) {
    const state = await store.read();
    const row = state.jobs.find(job => job.id === id);
    if (!row) throw new TrackerError('Job not found.', 404);
    const events = state.events.filter(event => event.job_id === id).sort((a, b) => b.id - a.id).slice(0, 100)
      .map(({id, actor, changes, created_at}) => ({id, actor, changes, created_at}));
    const holdManifest = companyHoldScope(id);
    return {job: viewJob(row), source: row.source, events, ...(holdManifest && {holdManifest})};
  }
  async function mutate(command, actor) {
    if (!command || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(command.requestId ?? '')) throw new TrackerError('A UUID requestId is required.');
    if (command.action === 'import-rows' && actor !== 'agent') throw new TrackerError('Use the local tracker command to import rows.', 403);
    if (!['create', 'update', 'import', 'import-rows'].includes(command.action)) throw new TrackerError('Unknown action.');
    const fingerprint = createHash('sha256').update(JSON.stringify({actor, command})).digest('hex');
    // The store lock serializes retries of the same command before checking its saved result.
    return store.transaction((state, skipWrite) => {
      const requestId = command.requestId.toLowerCase();
      const prior = state.requests[requestId];
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new TrackerError('requestId was already used for a different command.', 409);
        skipWrite();
        return prior.result;
      }
      const now = new Date().toISOString();
      const byId = new Map(state.jobs.map(row => [row.id, row]));
      let result;
      function event(id, changes) {
        state.events.push({id: state.nextEventId++, job_id: id, request_id: requestId, actor, changes, created_at: now});
      }
      if (command.action === 'import' || command.action === 'import-rows') {
        if (command.action === 'import' && (typeof command.csv !== 'string' || Buffer.byteLength(command.csv) > 3.5e6)) throw new TrackerError('CSV must be text and at most 3.5 MB.');
        const incoming = command.action === 'import' ? importCsv(command.csv) : importRows(command.rows);
        const holds = incoming.filter(({data}) => isCompanyHold(data.queue)).map(({id, data}) => ({id, company: data.company}));
        if (command.holdManifest !== undefined) validateCompanyHoldScope(command.holdManifest, holds);
        // Existing Record IDs are skipped, never overwritten.
        const inserted = incoming.filter(({id}) => !byId.has(id));
        // A snapshot without manifest metadata can still skip existing held records.
        if (command.holdManifest === undefined && holds.length) {
          const insertedIds = new Set(inserted.map(({id}) => id));
          const newHolds = holds.filter(({id}) => insertedIds.has(id));
          if (newHolds.length) validateCompanyHoldScope(undefined, newHolds);
        }
        for (const {id, data, source} of inserted) {
          state.jobs.push({id, data, source, version: 1, created_at: now, updated_at: now});
          event(id, {action: 'import'});
        }
        result = {imported: inserted.length, skipped: incoming.length - inserted.length};
      } else if (command.action === 'create') {
        const data = validatePatch(command.job, blankJob());
        if (isCompanyHold(data.queue)) throw new TrackerError('Import a manifest-approved Record ID to create a role on major company hold.');
        const row = {id: `JB-${randomUUID()}`, data, source: {}, version: 1, created_at: now, updated_at: now};
        state.jobs.push(row);
        event(row.id, {action: 'create', after: data});
        result = {job: viewJob(row)};
      } else {
        if (typeof command.id !== 'string' || !Number.isInteger(command.version) || command.version < 1) throw new TrackerError('id and current version are required.');
        const row = byId.get(command.id);
        if (!row) throw new TrackerError('Job not found.', 404);
        if (row.version !== command.version) throw new TrackerError('This role changed since you opened it. Reload the role before saving; your edits have not been applied.', 409);
        const current = row.data;
        const blank = blankJob();
        let validationBase = current;
        if (command.undoOf) {
          const latest = state.events.findLast(item => item.job_id === command.id);
          const previous = latest?.changes.fields;
          const expected = previous && Object.fromEntries(Object.entries(previous).map(([field, change]) => [field, change.before ?? blank[field]]));
          if (latest?.request_id !== String(command.undoOf).toLowerCase() || latest.actor !== actor || !isDeepStrictEqual(command.patch, expected)) {
            throw new TrackerError('This change can no longer be undone.', 409);
          }
          // An exact reversal restores old dates and history, even for imported roles without milestones.
          validationBase = {...current, stage: command.patch.stage ?? current.stage};
        }
        const data = validatePatch(command.patch, validationBase);
        validateCompanyHoldUpdate(command.holdManifest, command.id, current, data);
        // Diff the validated record, not the patch, so stamped milestone dates appear in activity.
        const changes = Object.fromEntries(Object.entries(data).filter(([k,v]) => !same(current[k] ?? blank[k], v)).map(([k,v]) => [k, {before: current[k], after: v}]));
        const starOnly = Object.keys(changes).length === 1 && Object.hasOwn(changes, 'starred');
        row.data = data;
        row.version += 1;
        if (!starOnly) row.updated_at = now;
        event(command.id, {action: 'update', fields: changes});
        result = {job: viewJob(row)};
      }
      // Store a copy so later in-place edits to the row cannot change a replayed result.
      state.requests[requestId] = {fingerprint, result: structuredClone(result), created_at: now};
      return result;
    });
  }
  async function csv() { return exportCsv([...(await store.read()).jobs].sort(byCreated)); }
  return {list, view, detail, mutate, csv};
}
