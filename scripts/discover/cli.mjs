import { parseArgs } from 'node:util';
import { profileLocale, readProfileJson } from '../../server/profile.mjs';
import { openStore } from '../../server/tracker/store.mjs';
import { intakeDiscoveries } from '../../server/discover/intake.mjs';
import { captureJobSpy, channels, defaultTimeout } from '../../server/discover/jobspy.mjs';

const usage = 'Usage: npm run discover -- "software engineer" --site naukri,linkedin --location "<city>" --hours 72 --results 15 [--timeout seconds] [--fetch-description] [--import] [--json]';

function readOptions(args) {
  const {values, positionals} = parseArgs({
    args, allowPositionals: true,
    options: {
      site: {type: 'string', default: 'linkedin,naukri'},
      // The first target location in profile/profile.json is the default.
      location: {type: 'string', default: readProfileJson('profile.json').targets?.locations?.[0] ?? ''},
      hours: {type: 'string', default: '72'},
      results: {type: 'string', default: '15'},
      timeout: {type: 'string', default: String(defaultTimeout)},
      'fetch-description': {type: 'boolean'},
      import: {type: 'boolean'},
      json: {type: 'boolean'},
      help: {type: 'boolean', short: 'h'}
    }
  });
  if (values.help) return null;
  const [term] = positionals;
  if (positionals.length !== 1 || !term.trim()) throw new Error('Provide one search term.');
  const boards = [...new Set(values.site.toLowerCase().split(',').map(board => board.trim()))];
  if (boards.some(board => !Object.hasOwn(channels, board))) throw new Error(`Choose boards from ${Object.keys(channels).join(', ')}.`);
  for (const flag of ['hours', 'results', 'timeout']) {
    if (!/^\d+$/.test(values[flag]) || !Number.isSafeInteger(Number(values[flag])) || Number(values[flag]) < 1) {
      throw new Error(`--${flag} must be a positive integer.`);
    }
  }
  if (Number(values.timeout) > 2147483) throw new Error('--timeout is too large.');
  if (!values.location.trim()) throw new Error('Provide --location or set targets.locations in profile/profile.json.');
  return {
    term, boards, location: values.location, country: profileLocale().country, hours: Number(values.hours), results: Number(values.results),
    timeout: Number(values.timeout), fetchDescription: values['fetch-description'], write: values.import, json: values.json
  };
}

const singleLine = value => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const short = value => value.length > 48 ? `${singleLine(value.slice(0, 45))}...` : singleLine(value);

function printPreview(result) {
  console.log(`Discovery ${result.mode}`);
  if (result.rows.length) {
    console.table(result.rows.map(row => {
      let detail = '';
      if (row.match) detail = `${row.match.id} (${row.match.stage}${row.match.archived ? ', archived' : ''})`;
      if (row.scores) detail += ` company ${row.scores.company.toFixed(2)}, title ${row.scores.title.toFixed(2)}`;
      if (row.missing) detail = row.missing.join(', ');
      return {Board: row.board, Company: short(row.company), Role: short(row.role), Result: row.status, Detail: singleLine(detail)};
    }));
  }
  const {imported, skippedExisting} = result.summary;
  console.log(`Imported ${imported}, skipped ${skippedExisting} existing.`);
  for (const [index, chunk] of result.chunks.entries()) {
    const outcome = chunk.error ? `failed (${singleLine(chunk.error)})` : `imported ${chunk.imported}, skipped ${chunk.skipped}`;
    console.log(`Chunk ${index + 1}: ${outcome} (${chunk.rows} rows, ${chunk.bytes} bytes, request ${chunk.requestId}).`);
  }
  for (const {board, status, rowCount, exitCode, stderrTail} of result.boards) {
    console.log(`${board}: ${status} (${rowCount} captured, exit ${exitCode ?? 'unavailable'})`);
    if (status !== 'ok' && stderrTail) {
      console.log(stderrTail.split('\n').map(line => `  ${singleLine(line)}`).join('\n'));
    }
  }
}

async function main() {
  let options;
  try { options = readOptions(process.argv.slice(2)); }
  catch (error) {
    console.error(`${error.message}\n${usage}`);
    process.exitCode = 2;
    return;
  }
  if (!options) {
    console.log(usage);
    return;
  }
  try {
    const capture = await captureJobSpy(options);
    const result = await intakeDiscoveries(openStore(), capture, options);
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else printPreview(result);
    if (result.boards.every(board => board.status.startsWith('unreachable')) || result.chunks.some(chunk => chunk.error)) process.exitCode = 1;
  } catch (error) {
    console.error(error.status || error.exitCode ? error.message : 'Discovery failed. Check the tracker store and the JobSpy setup.');
    process.exitCode = error.exitCode ?? 1;
  }
}

await main();
