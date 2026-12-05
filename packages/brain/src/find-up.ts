import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Reads a package file by searching upwards from the current module.
 * Works both from src/ (tests) and from the bundle in dist/.
 */
export function readPackageFile(moduleUrl: string, relative: string): string {
  let dir = path.dirname(fileURLToPath(moduleUrl));
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, relative);
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
    dir = path.dirname(dir);
  }
  throw new Error(`Package file not found: ${relative}`);
}

/** Removes the first-level heading of a Markdown text. */
export function stripTitle(md: string): string {
  return md.replace(/^# .*\n+/, "").trim();
}
