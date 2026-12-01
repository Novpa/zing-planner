import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: "postgresql://orbit:orbit@localhost:5440/orbit_test",
      JWT_ACCESS_SECRET: "test-access",
      JWT_REFRESH_SECRET: "test-refresh",
      // The web app is also reachable at an old address (e.g. while moving to a new domain).
      EXTRA_WEB_ORIGINS: "https://old-orbit.vercel.app/",
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      RECORDINGS_DIR: "storage/test-recordings",
      NOTE_FILES_DIR: "storage/test-note-files",
      // Throwaway Web Push keys for tests only (the push call itself is faked).
      VAPID_PUBLIC_KEY: "BDoF0kgBDyinUnbj8hkQy8i9_IMJKI9leMRbj4IpH9Cj0Lo-Grhr7rFaYRBZQuK_fVv-b8T9hn0lU0Rf1nOIrwI",
      VAPID_PRIVATE_KEY: "zbuHHXSfU1NVrbSwwRZIGqlhIfNdynzbantvQ-nKa1o",
    },
    globalSetup: "./test/global-setup.ts",
    fileParallelism: false,
  },
});
