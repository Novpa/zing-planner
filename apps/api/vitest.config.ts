import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: "postgresql://orbit:orbit@localhost:5440/orbit_test",
      JWT_ACCESS_SECRET: "test-access",
      JWT_REFRESH_SECRET: "test-refresh",
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      RECORDINGS_DIR: "storage/test-recordings",
    },
    globalSetup: "./test/global-setup.ts",
    fileParallelism: false,
  },
});
