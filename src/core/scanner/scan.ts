import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "../fs-utils.js";
import { detectStack, type StackInfo } from "./stack.js";
import { classify, type SignalCategory } from "./signals.js";
import { extractTerms } from "./terms.js";

/**
 * O scanner NÃO tenta entender o negócio: ele reúne evidências baratas
 * (estrutura, stack, arquivos com cara de domínio, nomes recorrentes) para
 * que o agente decida o que ler a fundo. A interpretação é do agente.
 */

export const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "target", "bin", "obj", "vendor",
  ".next", ".nuxt", ".venv", "venv", "env", "__pycache__", ".idea", ".vscode",
  "coverage", ".gradle", ".terraform", "tmp", ".cache",
]);

const MAX_FILES = 20000;
const MAX_TERM_FILE_BYTES = 200_000;

export interface ScanOptions {
  maxDepthTree?: number;
  maxPerCategory?: number;
  maxTerms?: number;
  /** Caminhos absolutos a ignorar (ex.: o próprio diretório do cérebro). */
  ignorePaths?: string[];
}

export interface ScanResult {
  raiz: string;
  total_arquivos: number;
  truncado: boolean;
  stack: StackInfo;
  estrutura: string;
  contextos_candidatos: { nome: string; caminho: string; arquivos: number }[];
  sinais: Record<SignalCategory, string[]>;
  termos_frequentes: { termo: string; ocorrencias: number; arquivos: string[] }[];
  linguagens: Record<string, number>;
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
  const sinais = {} as Record<SignalCategory, string[]>;
  for (const f of files) {
    for (const cat of classify(f)) {
      (sinais[cat] ??= []).push(f);
    }
  }
  for (const k of Object.keys(sinais) as SignalCategory[]) {
    sinais[k] = rankByDomainRelevance(sinais[k]).slice(0, maxPer);
  }

  const linguagens: Record<string, number> = {};
  for (const f of files) {
    const ext = path.extname(f).slice(1).toLowerCase();
    if (ext) linguagens[ext] = (linguagens[ext] ?? 0) + 1;
  }

  const domainFiles = uniq([
    ...(sinais.modelo ?? []),
    ...(sinais.regras ?? []),
    ...(sinais.eventos ?? []),
    ...(sinais.aplicacao ?? []),
    ...(sinais.persistencia ?? []),
  ]);
  const termos = await extractTerms(base, domainFiles, MAX_TERM_FILE_BYTES, opts.maxTerms ?? 40);

  return {
    raiz: toPosix(path.relative(root, base)) || ".",
    total_arquivos: files.length,
    truncado: truncated,
    stack: await detectStack(base, files),
    estrutura: renderTree(files, opts.maxDepthTree ?? 3),
    contextos_candidatos: candidateContexts(files),
    sinais,
    termos_frequentes: termos,
    linguagens: Object.fromEntries(Object.entries(linguagens).sort((a, b) => b[1] - a[1]).slice(0, 12)),
  };
}

/**
 * Diretórios que costumam representar módulos/contextos: filhos de
 * src/, modules/, domain/, apps/, packages/, services/, contexts/ etc.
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
  const counts = new Map<string, { nome: string; caminho: string; arquivos: number }>();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 0; i < parts.length - 1; i++) {
      const parent = parts[i]!.toLowerCase();
      const name = parts[i + 1];
      if (!name || i + 1 === parts.length - 1) break;
      if (CONTEXT_PARENTS.has(parent) && !GENERIC_DIRS.has(name.toLowerCase())) {
        const caminho = parts.slice(0, i + 2).join("/");
        const cur = counts.get(caminho) ?? { nome: name, caminho, arquivos: 0 };
        cur.arquivos++;
        counts.set(caminho, cur);
        break;
      }
    }
  }
  return [...counts.values()].filter((c) => c.arquivos >= 2).sort((a, b) => b.arquivos - a.arquivos).slice(0, 30);
}

function rankByDomainRelevance(list: string[]): string[] {
  const penalty = (f: string) =>
    (/(^|\/)(test|tests|spec|__tests__)\//i.test(f) ? 1 : 0) + f.split("/").length * 0.01;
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
  const render = (node: Node, indent: string) => {
    for (const [name, child] of [...node.children].sort((a, b) => a[0].localeCompare(b[0]))) {
      const total = countFiles(child);
      lines.push(`${indent}${name}/ (${total})`);
      render(child, indent + "  ");
    }
  };
  const countFiles = (n: Node): number => n.files + [...n.children.values()].reduce((s, c) => s + countFiles(c), 0);
  render(root, "");
  if (root.files) lines.push(`(${root.files} arquivos na raiz)`);
  return lines.slice(0, 200).join("\n") + (lines.length > 200 ? "\n…" : "");
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
