import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { exportCompanyHolds } from '../../server/tracker/company-holds.mjs';
import { tracker } from '../../server/tracker/service.mjs';
const [action, argument] = process.argv.slice(2);
if (!['list', 'get', 'command', 'export', 'import', 'export-holds'].includes(action)) {
  console.log('Tracker: list | get <id> | command <JSON-file> | export | import <CSV-file> | export-holds\nCommands use a stable requestId UUID. Updates require the current job version. No messages or applications are sent.');
  process.exit(action ? 1 : 0);
}
try {
  const service = tracker();
  let result;
  if (action === 'export-holds') result = exportCompanyHolds();
  else if (action === 'list') result = await service.list();
  else if (action === 'get') result = await service.detail(argument);
  else if (action === 'export') process.stdout.write(await service.csv());
  else if (action === 'import') result = await service.mutate({requestId: randomUUID(), action: 'import', csv: await readFile(argument, 'utf8')}, 'agent');
  else result = await service.mutate(JSON.parse(await readFile(argument, 'utf8')), 'agent');
  if (result) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.status ? error.message : 'Tracker command failed. Check the store file and command input.');
  process.exitCode = 1;
}
