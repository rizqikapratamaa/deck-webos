import { defineConfig, devices } from '@playwright/test';
import { BASE_URL } from './env.js';

/** ADR-0015: desktop Chromium, iPhone-sized WebKit, Pixel-sized Chromium; one worker. */
export default defineConfig({
  testDir: './tests',
  outputDir: '../test-results',
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { outputFolder: '../playwright-report', open: 'never' }]]
    : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      grepInvert: /@mobile/,
    },
    { name: 'iphone-webkit', use: { ...devices['iPhone SE (3rd gen)'] }, grep: /@mobile|@all/ },
    { name: 'pixel-chromium', use: { ...devices['Pixel 7'] }, grep: /@mobile|@all/ },
  ],
});
