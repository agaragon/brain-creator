import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { cerebro: path.resolve(import.meta.dirname, "packages/cerebro/src/lib.ts") } },
  test: { include: ["test/**/*.test.ts"], exclude: ["**/test-fixtures/**", "node_modules/**"] },
});
