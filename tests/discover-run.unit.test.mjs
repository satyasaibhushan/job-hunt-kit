import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { captureJobSpy } from '../server/discover/jobspy.mjs';
// The fake board needs time to start Node before it writes; a slow laptop can take most of a second.

test('a timed-out JobSpy board releases the child processes and the next board still runs', {timeout: 15000}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'job-hunt-kit-jobspy-test-'));
  const previousPath = process.env.PATH;
  try {
    await writeFile(join(dir, 'uvx'), `#!${process.execPath}
const {spawn} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const flag = name => process.argv[process.argv.indexOf(name) + 1];
if (flag('--site') === 'naukri') {
  process.stderr.write('scrape started\\n');
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {stdio: 'inherit'});
  setTimeout(() => {}, 6000);
} else {
  writeFileSync(flag('-o'), JSON.stringify({id: 'li-1', company: 'Test Co', title: 'Engineer'}));
}
`, {mode: 0o700});
    process.env.PATH = [dir, previousPath].filter(Boolean).join(delimiter);
    const result = await captureJobSpy({term: 'Engineer', boards: ['naukri', 'linkedin'], location: 'India', hours: 24, results: 1, timeout: 2});
    assert.deepEqual(result.boards.map(({board, status, rowCount}) => ({board, status, rowCount})), [
      {board: 'naukri', status: 'unreachable (timed out)', rowCount: 0},
      {board: 'linkedin', status: 'ok', rowCount: 1}
    ]);
    assert.match(result.boards[0].stderrTail, /scrape started/);
    assert.equal(result.postings[0].role, 'Engineer');
  } finally {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    await rm(dir, {recursive: true, force: true});
  }
});
