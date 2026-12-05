import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "brain";
import { IGNORED_DIRS } from "./scanner/scan.js";

const MAX_BYTES = 120_000;

/** Reads part of a file from the analyzed repository, with line numbers. */
export async function readRepoFile(
  repoRoot: string,
  relative: string,
  start = 1,
  maxLines = 300,
): Promise<{ path: string; total_lines: number; content: string; truncated: boolean }> {
  const abs = resolveInside(repoRoot, relative);
  const st = await fs.stat(abs);
  if (!st.isFile()) throw new Error(`Not a file: ${relative}`);
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) throw new Error(`Binary file: ${relative}`);
  const text = buf.subarray(0, MAX_BYTES).toString("utf8");
  const lines = text.split(/\r?\n/);
  const first = Math.max(1, start);
  const slice = lines.slice(first - 1, first - 1 + maxLines);
  return {
    path: relative,
    total_lines: lines.length,
    content: slice.map((l, i) => `${String(first + i).padStart(5)}  ${l}`).join("\n"),
    truncated: first - 1 + maxLines < lines.length || buf.length > MAX_BYTES,
  };
}

export interface RepoMatch {
  file: string;
  line: number;
  text: string;
}

/** Regular-expression search over the repository's text files. */
export async function searchRepo(
  repoRoot: string,
  pattern: string,
  opts: { extensions?: string[]; ignorePaths?: string[]; limit?: number } = {},
): Promise<{ results: RepoMatch[]; truncated: boolean }> {
  const re = new RegExp(pattern, "i");
  const limit = opts.limit ?? 50;
  const exts = opts.extensions?.map((e) => (e.startsWith(".") ? e : `.${e}`).toLowerCase());
  const ignore = new Set((opts.ignorePaths ?? []).map((p) => path.resolve(p)));
  const results: RepoMatch[] = [];
  let truncated = false;
  let scanned = 0;

  async function walk(dir: string): Promise<boolean> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (IGNORED_DIRS.has(e.name) || e.name.startsWith(".") || ignore.has(full)) continue;
        if (!(await walk(full))) return false;
        continue;
      }
      if (!e.isFile()) continue;
      if (exts && !exts.includes(path.extname(e.name).toLowerCase())) continue;
      if (++scanned > 20000) {
        truncated = true;
        return false;
      }
      let buf: Buffer;
      try {
        const st = await fs.stat(full);
        if (st.size > 500_000) continue;
        buf = await fs.readFile(full);
      } catch {
        continue;
      }
      if (buf.subarray(0, 8000).includes(0)) continue;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i]!)) {
          results.push({
            file: toPosix(path.relative(repoRoot, full)),
            line: i + 1,
            text: lines[i]!.trim().slice(0, 200),
          });
          if (results.length >= limit) {
            truncated = true;
            return false;
          }
        }
      }
    }
    return true;
  }
  await walk(path.resolve(repoRoot));
  return { results, truncated };
}
