import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/cloud.spec.ts",
  use: {
    baseURL: "http://127.0.0.1:3000",
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {},
  },
  webServer: {
    command:
      "npm run dev -- --host 0.0.0.0 --port 3000 --strictPort --bypass-lock",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: !process.env.CI,
  },
});
