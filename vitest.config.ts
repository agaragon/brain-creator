import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { brain: path.resolve(import.meta.dirname, "packages/brain/src/lib.ts") } },
  test: { include: ["test/**/*.test.ts"], exclude: ["**/test-fixtures/**", "node_modules/**"] },
});
