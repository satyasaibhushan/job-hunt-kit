import assert from 'node:assert/strict';
import test from 'node:test';
import { authorize } from '../server/tracker/http.mjs';

test('local tracker accepts only loopback hosts on its configured port', () => {
  const request = host => ({
    method: 'GET',
    headers: { host, 'x-tracker-client': 'browser' },
  });
  const alternate = { local: true, localPort: 4318 };
  const invalidHost = { status: 403, message: 'Invalid local host.' };

  assert.doesNotThrow(() => authorize(request('127.0.0.1:4317'), { local: true }));
  assert.doesNotThrow(() => authorize(request('127.0.0.1:4318'), alternate));
  assert.doesNotThrow(() => authorize(request('localhost:4318'), alternate));
  assert.throws(() => authorize(request('127.0.0.1:4317'), alternate), invalidHost);
  assert.throws(() => authorize(request('example.test:4318'), alternate), invalidHost);
});
