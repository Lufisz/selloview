// Runs the real app with a synthetic store and a signed-in owner until app_qa.py stops it.
import {
  ALICE,
  connectOwner,
  createScenario,
  waitForSnapshot,
} from '../helpers/shopify-scenario.mjs';

const cleanups = [];
const lifecycle = { after: (cleanup) => cleanups.unshift(cleanup) };

process.once('SIGTERM', async () => {
  for (const cleanup of cleanups) await cleanup();
  process.exit(0);
});

const scenario = await createScenario(lifecycle);
const { browser: owner } = await scenario.signIn(ALICE);
await connectOwner(owner);
await waitForSnapshot(owner);

console.log(
  JSON.stringify({
    origin: scenario.handle.origin,
    ownerCookies: Object.fromEntries(owner.cookies),
  }),
);
