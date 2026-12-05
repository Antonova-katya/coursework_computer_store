import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  projects: [
    {
      name: 'chrome',
      use: {
        channel: 'chrome',
        baseURL: 'http://localhost:5173',
        trace: 'retain-on-failure',
      },
    },
  ],
});