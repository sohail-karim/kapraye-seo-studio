import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so the React Router plugin is not loaded for unit tests.
export default defineConfig({
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
