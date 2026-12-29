import assert from 'node:assert/strict';
import { RULES_ID } from '../../src/game/rules/rules_id.js';
import test from 'node:test';
import { loadConfig, type BackendConfig } from '../src/config.js';
import { createApp } from '../src/server.js';
import { BASE_CONFIG as BASE } from './helpers.js';

async function health(config: BackendConfig) {
  const app = await createApp(config, { logger: false });
  try {
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    return res.json() as { ok: boolean; lobbies: number; sha: string };
  } finally {
    await app.close();
  }
}

test('/health reports the commit the server runs', async () => {
  assert.deepEqual(await health({ ...BASE, GIT_SHA: 'abc1234def5678' }), {
    ok: true,
    lobbies: 0,
    sha: 'abc1234def5678',
    rulesId: RULES_ID
  });
});

// The page's path (#356): a blocking list names `onrender.com/health`.
test('/api/v1/server answers like /health, to another origin too', async (t) => {
  const app = await createApp(BASE, { logger: false });
  t.after(() => app.close());
  const get = (url: string) =>
    app.inject({ method: 'GET', url, headers: { origin: 'https://page.example' } });
  const [page, check] = await Promise.all([get('/api/v1/server'), get('/health')]);
  assert.equal(page.statusCode, 200);
  assert.deepEqual(page.json(), check.json());
  assert.equal(
    page.headers['access-control-allow-origin'],
    check.headers['access-control-allow-origin']
  );
});

// The page falls back to /health on this 404, which it can only read with the CORS header.
test('an unknown path is a 404 the page can read', async (t) => {
  const app = await createApp(BASE, { logger: false });
  t.after(() => app.close());
  const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
  assert.equal(res.statusCode, 404);
  assert.ok(res.headers['access-control-allow-origin']);
});

test('/health says unknown when the commit is not configured', async () => {
  assert.equal((await health(BASE)).sha, 'unknown');
});

test("the commit comes from GIT_SHA, then Render's RENDER_GIT_COMMIT, then git", () => {
  assert.equal(loadConfig({ GIT_SHA: 'aaa', RENDER_GIT_COMMIT: 'bbb' }).GIT_SHA, 'aaa');
  assert.equal(loadConfig({ RENDER_GIT_COMMIT: 'bbb' }).GIT_SHA, 'bbb');
  // a checkout (CI, dev) answers from git, anything else is "unknown"
  assert.match(loadConfig({}).GIT_SHA ?? '', /^([0-9a-f]{40}|unknown)$/);
});
