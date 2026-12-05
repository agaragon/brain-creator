import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { BrainStore } from "./store.js";

const run = promisify(execFile);

export interface DriftItem {
  id: string;
  titulo: string;
  status: string;
  atualizado_em?: string;
  motivo: "evidencia_removida" | "evidencia_alterada";
  evidencia: string;
  alterada_em?: string;
}

/**
 * Aponta documentos que podem estar desatualizados em relação ao código:
 * evidências que não existem mais ou que mudaram (segundo o Git) depois
 * da última atualização do documento. É um indício, não uma certeza.
 */
export async function detectDrift(store: BrainStore, codeRoot: string): Promise<{ itens: DriftItem[]; git: boolean }> {
  const git = await isGitRepo(codeRoot);
  const itens: DriftItem[] = [];
  const { docs } = await store.loadAll();
  const lastChange = new Map<string, string | undefined>();

  for (const d of docs) {
    if (d.meta.status === "obsoleto") continue;
    for (const ev of d.meta.evidencias) {
      const file = ev.split("#")[0]!.replace(/:\d+(-\d+)?$/, "");
      const base = { id: d.meta.id, titulo: d.meta.titulo, status: d.meta.status, atualizado_em: d.meta.atualizado_em, evidencia: ev };
      if (!(await exists(path.resolve(codeRoot, file)))) {
        itens.push({ ...base, motivo: "evidencia_removida" });
        continue;
      }
      if (!git || !d.meta.atualizado_em) continue;
      if (!lastChange.has(file)) lastChange.set(file, await lastCommitDate(codeRoot, file));
      const changed = lastChange.get(file);
      if (changed && changed > d.meta.atualizado_em) {
        itens.push({ ...base, motivo: "evidencia_alterada", alterada_em: changed });
      }
    }
  }
  return { itens, git };
}

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await run("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"]);
    return true;
  } catch {
    return false;
  }
}

async function lastCommitDate(dir: string, file: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["-C", dir, "log", "-1", "--format=%cs", "--", file]);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
