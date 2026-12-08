import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { openStore } from '../../server/tracker/store.mjs';
import { runWatch, watchSources } from '../../server/discover/watch.mjs';

const usage = 'Usage: npm run watch -- [--source yc,getro-peakxv,getro-accel,hn,goodfit,indeed,naukri] [--import] [--json]';

function readOptions() {
  const {values} = parseArgs({options: {
    source: {type: 'string'}, import: {type: 'boolean'}, json: {type: 'boolean'}, help: {type: 'boolean', short: 'h'}
  }});
  if (values.help) return null;
  const selected = values.source === undefined ? watchSources
    : [...new Set(values.source.split(',').map(board => board.trim().toLowerCase()))];
  if (selected.some(board => !watchSources.includes(board))) throw new Error('Choose a source listed in the watch command usage.');
  return {selected, write: values.import, json: values.json};
}

async function saveSummary({rows, ...summary}) {
  const stateHome = process.env.XDG_STATE_HOME;
  const dir = join(stateHome && isAbsolute(stateHome) ? stateHome : join(homedir(), '.local/state'), 'job-hunt-kit/watch');
  await mkdir(dir, {recursive: true, mode: 0o700});
  const file = join(dir, summary.capturedAt.replaceAll(':', '-') + '.json');
  await writeFile(file, JSON.stringify(summary, null, 2) + '\n', {flag: 'wx', mode: 0o600});
  return file;
}

function print(result) {
  console.log(`Watcher ${result.mode}`);
  for (const board of result.boards) {
    const {label, status, reason, found} = board;
    if (found === null) {
      console.log(`${label}: ${status}${reason ? '. ' + reason : ''}`);
      continue;
    }
    const routes = Object.entries(board.applyRoutes).map(([route, count]) => `${route} ${count}`).join(', ');
    console.log(`${label}: ${found} found, ${board.new} new, ${board.exact} exact, ${board.possibleDuplicates} possible duplicates, ${board.missing} incomplete.`);
    if (routes) console.log(`  Apply routes: ${routes}`);
  }
  console.log(`Imported ${result.summary.imported}, skipped ${result.summary.skippedExisting} existing.`);
  for (const {error, requestId} of result.chunks) if (error) console.log(`Import failed for request ${requestId}. ${error}`);
  console.log(`Summary saved to ${result.reportFile}`);
}

async function main() {
  let options;
  try { options = readOptions(); }
  catch (error) { console.error(error.message + '\n' + usage); process.exitCode = 2; return; }
  if (!options) { console.log(usage); return; }
  try {
    const result = await runWatch(openStore(), options);
    result.reportFile = await saveSummary(result);
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else print(result);
    if (!result.boards.some(board => board.status === 'ok') || result.chunks.some(chunk => chunk.error)) process.exitCode = 1;
  } catch (error) {
    console.error(error.status ? error.message : 'Watcher failed. Check the tracker store and summary directory.');
    process.exitCode = 1;
  }
}

await main();
