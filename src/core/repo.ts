import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveInside, toPosix } from "./fs-utils.js";
import { IGNORED_DIRS } from "./scanner/scan.js";

const MAX_BYTES = 120_000;

/** Lê um trecho de arquivo do repositório analisado, com números de linha. */
export async function readRepoFile(
  repoRoot: string,
  relative: string,
  inicio = 1,
  maxLinhas = 300,
): Promise<{ caminho: string; total_linhas: number; conteudo: string; truncado: boolean }> {
  const abs = resolveInside(repoRoot, relative);
  const st = await fs.stat(abs);
  if (!st.isFile()) throw new Error(`Não é um arquivo: ${relative}`);
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) throw new Error(`Arquivo binário: ${relative}`);
  const text = buf.subarray(0, MAX_BYTES).toString("utf8");
  const lines = text.split(/\r?\n/);
  const start = Math.max(1, inicio);
  const slice = lines.slice(start - 1, start - 1 + maxLinhas);
  return {
    caminho: relative,
    total_linhas: lines.length,
    conteudo: slice.map((l, i) => `${String(start + i).padStart(5)}  ${l}`).join("\n"),
    truncado: start - 1 + maxLinhas < lines.length || buf.length > MAX_BYTES,
  };
}

export interface RepoMatch {
  arquivo: string;
  linha: number;
  texto: string;
}

/** Busca por expressão regular nos arquivos de texto do repositório. */
export async function searchRepo(
  repoRoot: string,
  padrao: string,
  opts: { extensoes?: string[]; ignorePaths?: string[]; limite?: number } = {},
): Promise<{ resultados: RepoMatch[]; truncado: boolean }> {
  const re = new RegExp(padrao, "i");
  const limit = opts.limite ?? 50;
  const exts = opts.extensoes?.map((e) => (e.startsWith(".") ? e : `.${e}`).toLowerCase());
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
            arquivo: toPosix(path.relative(repoRoot, full)),
            linha: i + 1,
            texto: lines[i]!.trim().slice(0, 200),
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
  return { resultados: results, truncado: truncated };
}
