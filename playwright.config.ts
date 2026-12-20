import { defineConfig, devices } from '@playwright/test';

const web = 'http://127.0.0.1:5187';
export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL: web,
    channel: process.env.PW_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined),
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  globalSetup: './tests/browser/servers.ts',
});
