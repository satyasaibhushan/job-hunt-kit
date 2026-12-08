import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { stringify } from 'csv-stringify/sync';
import { mergeCaptures, researchRows, validatedCsv } from './records.mjs';

const { values, positionals } = parseArgs({ options: { out: { type: 'string' }, live: { type: 'string' } }, allowPositionals: true });
if (!values.out || !positionals.length) throw Error('Usage: prepare.mjs --out NEW_DIRECTORY [--live TRACKER_LIST_JSON] CAPTURE_OR_MASTER_JSON ...');
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const inputs = await Promise.all(positionals.map(read));
const master = mergeCaptures(inputs);
if (!master.length) throw Error('No captured jobs');
const live = values.live ? await read(values.live) : null;
if (live && !Array.isArray(live.jobs)) throw Error('Live snapshot must be CLI list output');
const rows = live ? researchRows(master, live.jobs) : [];
// Validate every command before creating output. Preparation never opens a database connection.
const commands = [];
for (let i = 0; i < rows.length; i += 200) commands.push({ action: 'import', requestId: randomUUID(), csv: validatedCsv(rows.slice(i, i + 200)) });
await mkdir(values.out, { mode: 0o700 });
const save = (name, value) => writeFile(path.join(values.out, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
await save('master.json', master);
await save('master.csv', stringify(master.map(({ observations, ...job }) => ({ ...job, sourceEvidence: JSON.stringify(observations) })), { header: true }));
const files = [];
for (const [index, command] of commands.entries()) { const name = `import-${index + 1}.json`; await save(name, command); files.push(name); }
const manifest = { preparedAt: new Date().toISOString(), masterCount: master.length, beforeCount: live?.jobs.length ?? null, newRecords: rows.length, skipped: live ? master.length - rows.length : null, ids: rows.map(r => r['Record ID']), files, captureWarnings: inputs.filter(i => i.error || i.endReason).map(i => ({ error: i.error, endReason: i.endReason })) };
await save('manifest.json', manifest);
console.log(JSON.stringify({ masterCount: manifest.masterCount, newRecords: manifest.newRecords, skipped: manifest.skipped, files }, null, 2));
