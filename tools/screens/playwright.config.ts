// `npm run check:screens`: opens the screens at phone, tablet and desktop sizes and measures them (screens.ts).
// A local tool, not part of the e2e suite or CI. Servers and ports (E2E_PORT, E2E_BACKEND_PORT) are the e2e ones.
import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'screens.ts',
  outputDir: 'out/results',
  workers: 2,
  retries: 0,
  timeout: 120_000,
  reporter: './reporter.ts',
  use: { ...base.use, trace: 'off', screenshot: 'off' },
  projects: [{ name: 'chromium' }, { name: 'webkit', use: { browserName: 'webkit' } }],
  // the first server is the backend: its turn clock runs at 1x here, so the "online" turns last their real 120 s
  webServer: [base.webServer ?? []].flat().map((server, i) => ({
    ...server,
    cwd: '../..',
    ...(i === 0 ? { env: { ...server.env, TURN_TIMER_TIME_SCALE: '1' } } : {})
  }))
});
