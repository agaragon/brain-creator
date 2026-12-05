import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "brain";
import { detectStack, type StackInfo } from "./stack.js";
import { classify, type SignalCategory } from "./signals.js";
import { extractTerms } from "./terms.js";

/**
 * The scanner does NOT try to understand the business: it gathers cheap
 * evidence (structure, stack, domain-looking files, recurring names) so the
 * agent can decide what to read in depth. Interpretation is up to the agent.
 */

export const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "target", "bin", "obj", "vendor",
  ".next", ".nuxt", ".venv", "venv", "env", "__pycache__", ".idea", ".vscode",
  "coverage", ".gradle", ".terraform", "tmp", ".cache",
]);

const MAX_FILES = 20000;
const MAX_TERM_FILE_BYTES = 200_000;

export interface ScanOptions {
  maxTreeDepth?: number;
  maxPerCategory?: number;
  maxTerms?: number;
  /** Absolute paths to skip (e.g. the brain directory itself). */
  ignorePaths?: string[];
}

export interface ScanResult {
  root: string;
  total_files: number;
  truncated: boolean;
  stack: StackInfo;
  structure: string;
  candidate_contexts: { name: string; path: string; files: number }[];
  signals: Record<SignalCategory, string[]>;
  frequent_terms: { term: string; occurrences: number; files: string[] }[];
  extensions: Record<string, number>;
}

export async function scanRepository(root: string, sub = ".", opts: ScanOptions = {}): Promise<ScanResult> {
  const base = resolveInside(root, sub);
  const ignorePaths = new Set((opts.ignorePaths ?? []).map((p) => path.resolve(p)));
  const files: string[] = [];
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (files.length >= MAX_FILES) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (IGNORED_DIRS.has(e.name) || ignorePaths.has(full)) continue;
        if (e.name.startsWith(".") && e.name !== ".github") continue;
        await walk(full);
      } else if (e.isFile()) {
        files.push(toPosix(path.relative(base, full)));
        if (files.length >= MAX_FILES) {
          truncated = true;
          return;
        }
      }
    }
  }
  await walk(base);
  files.sort();

  const maxPer = opts.maxPerCategory ?? 40;
  const signals = {} as Record<SignalCategory, string[]>;
  for (const f of files) {
    for (const cat of classify(f)) (signals[cat] ??= []).push(f);
  }
  for (const k of Object.keys(signals) as SignalCategory[]) {
    signals[k] = rankByDomainRelevance(signals[k]).slice(0, maxPer);
  }

  const extensions: Record<string, number> = {};
  for (const f of files) {
    const ext = path.extname(f).slice(1).toLowerCase();
    if (ext) extensions[ext] = (extensions[ext] ?? 0) + 1;
  }

  const domainFiles = uniq([
    ...(signals.model ?? []),
    ...(signals.rules ?? []),
    ...(signals.events ?? []),
    ...(signals.application ?? []),
    ...(signals.persistence ?? []),
  ]);

  return {
    root: toPosix(path.relative(root, base)) || ".",
    total_files: files.length,
    truncated,
    stack: await detectStack(base, files),
    structure: renderTree(files, opts.maxTreeDepth ?? 3),
    candidate_contexts: candidateContexts(files),
    signals,
    frequent_terms: await extractTerms(base, domainFiles, MAX_TERM_FILE_BYTES, opts.maxTerms ?? 40),
    extensions: Object.fromEntries(Object.entries(extensions).sort((a, b) => b[1] - a[1]).slice(0, 12)),
  };
}

/**
 * Directories that usually represent modules/contexts: children of
 * modules/, domain/, apps/, packages/, services/, contexts/ etc.
 */
const CONTEXT_PARENTS = new Set([
  "modules", "module", "domain", "domains", "contexts", "context", "bounded-contexts",
  "apps", "packages", "services", "features", "components", "core",
]);
const GENERIC_DIRS = new Set([
  "src", "lib", "app", "main", "java", "kotlin", "test", "tests", "spec", "utils", "util",
  "common", "shared", "config", "infra", "infrastructure", "api", "web", "ui", "public",
  "assets", "static", "styles", "types", "helpers", "migrations", "scripts", "docs",
  "domain", "application", "adapters", "ports", "controllers", "models", "entities",
  "services", "repositories", "handlers", "routes", "views", "templates", "resources",
]);

function candidateContexts(files: string[]) {
  const counts = new Map<string, { name: string; path: string; files: number }>();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 0; i < parts.length - 1; i++) {
      const parent = parts[i]!.toLowerCase();
      const name = parts[i + 1];
      if (!name || i + 1 === parts.length - 1) break;
      if (CONTEXT_PARENTS.has(parent) && !GENERIC_DIRS.has(name.toLowerCase())) {
        const dir = parts.slice(0, i + 2).join("/");
        const cur = counts.get(dir) ?? { name, path: dir, files: 0 };
        cur.files++;
        counts.set(dir, cur);
        break;
      }
    }
  }
  return [...counts.values()].filter((c) => c.files >= 2).sort((a, b) => b.files - a.files).slice(0, 30);
}

function rankByDomainRelevance(list: string[]): string[] {
  const penalty = (f: string) => (/(^|\/)(test|tests|spec|__tests__)\//i.test(f) ? 1 : 0) + f.split("/").length * 0.01;
  return [...list].sort((a, b) => penalty(a) - penalty(b) || a.localeCompare(b));
}

function renderTree(files: string[], maxDepth: number): string {
  interface Node { children: Map<string, Node>; files: number }
  const root: Node = { children: new Map(), files: 0 };
  for (const f of files) {
    const parts = f.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1 && i < maxDepth; i++) {
      const p = parts[i]!;
      if (!node.children.has(p)) node.children.set(p, { children: new Map(), files: 0 });
      node = node.children.get(p)!;
    }
    node.files++;
  }
  const lines: string[] = [];
  const countFiles = (n: Node): number => n.files + [...n.children.values()].reduce((s, c) => s + countFiles(c), 0);
  const render = (node: Node, indent: string) => {
    for (const [name, child] of [...node.children].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push(`${indent}${name}/ (${countFiles(child)})`);
      render(child, indent + "  ");
    }
  };
  render(root, "");
  if (root.files) lines.push(`(${root.files} files at the root)`);
  return lines.slice(0, 200).join("\n") + (lines.length > 200 ? "\n…" : "");
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
