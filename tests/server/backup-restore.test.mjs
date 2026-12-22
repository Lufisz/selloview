// Follows the backup and restore steps of docs/self-hosting.md with synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { curlAvailable, makeTemporaryDirectory } from '../helpers/app-server.mjs';
import {
  ALICE,
  connectOwner,
  createScenario,
  pairTv,
  waitForSnapshot,
} from '../helpers/shopify-scenario.mjs';

const http = { skip: (await curlAvailable()) ? false : 'curl is not installed' };
const run = promisify(execFile);

test('a restored backup brings back the owner, the store and the TV', http, async (t) => {
  const scenario = await createScenario(t);
  const { browser: owner } = await scenario.signIn(ALICE);
  await connectOwner(owner);
  const tv = await pairTv(scenario.handle, owner);
  const stateDirectory = scenario.environment.directory;
  const backup = path.join(await makeTemporaryDirectory(t), 'data');

  await scenario.handle.close();
  await run('cp', ['-a', stateDirectory, backup]);
  await fs.rm(stateDirectory, { recursive: true });
  await run('cp', ['-a', backup, stateDirectory]);
  await scenario.restart();

  assert.equal((await owner.loadSession()).status, 200, 'the owner is still signed in');
  const status = await waitForSnapshot(owner);
  assert.equal(status.json.connection.state, 'connected', 'the stored credentials still work');
  assert.equal((await tv.loadDisplay()).status, 200, 'the TV is still paired');
});
