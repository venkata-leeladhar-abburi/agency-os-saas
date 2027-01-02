import { defineConfig } from '@playwright/test';

// PORT lets a run keep clear of another server on this computer.
const url = `http://localhost:${process.env.PORT || 3000}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  webServer: {
    // SKIP_BUILD=1 starts the last build, for a second run with other settings (EXAMPLE_MODE).
    command: process.env.SKIP_BUILD ? 'pnpm start' : 'pnpm build && pnpm start',
    url,
    reuseExistingServer: true,
    timeout: 180_000,
  },
  use: {
    baseURL: url,
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined },
  },
});
