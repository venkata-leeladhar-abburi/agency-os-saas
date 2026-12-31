import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  webServer: {
    // SKIP_BUILD=1 starts the last build, for a second run with other settings (EXAMPLE_MODE).
    command: process.env.SKIP_BUILD ? 'pnpm start' : 'pnpm build && pnpm start',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 180_000,
  },
  use: {
    baseURL: 'http://localhost:3000',
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined },
  },
});
