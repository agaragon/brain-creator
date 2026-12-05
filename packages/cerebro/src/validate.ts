import { promises as fs } from "node:fs";
import path from "node:path";
import { CONTEXTUAL_TYPES, SECTIONS, pathFor } from "./formato/model.js";
import type { BrainStore } from "./store.js";
import { MANIFEST_FILE } from "./formato/manifesto.js";

export interface ValidationIssue {
  nivel: "erro" | "aviso";
  documento: string;
  mensagem: string;
}

/**
 * Verifica a integridade do cérebro. Erros quebram a navegação ou a
 * consulta; avisos indicam conteúdo incompleto.
 */
export async function validateBrain(store: BrainStore, repoRoot?: string): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  try {
    await store.readManifest();
  } catch (e) {
    return [{ nivel: "erro", documento: MANIFEST_FILE, mensagem: (e as Error).message }];
  }
  const { docs, issues: loadIssues } = await store.loadAll();
  for (const li of loadIssues) issues.push({ nivel: "erro", documento: li.path, mensagem: li.mensagem });

  const ids = new Map<string, string>();
  for (const d of docs) {
    const prev = ids.get(d.meta.id);
    if (prev) issues.push({ nivel: "erro", documento: d.path, mensagem: `id "${d.meta.id}" duplicado (também em ${prev})` });
    ids.set(d.meta.id, d.path);
  }
  const contexts = new Set(docs.filter((d) => d.meta.tipo === "contexto").map((d) => d.meta.id));

  for (const d of docs) {
    const { meta } = d;
    if (CONTEXTUAL_TYPES.includes(meta.tipo)) {
      if (!meta.contexto) {
        issues.push({ nivel: "erro", documento: d.path, mensagem: `tipo "${meta.tipo}" exige o campo contexto` });
      } else if (!contexts.has(meta.contexto)) {
        issues.push({ nivel: "erro", documento: d.path, mensagem: `contexto "${meta.contexto}" não existe` });
      }
    }
    try {
      const expected = pathFor(meta);
      if (expected !== d.path) {
        issues.push({ nivel: "aviso", documento: d.path, mensagem: `local esperado: ${expected}` });
      }
    } catch {
      /* já reportado acima */
    }
    for (const r of meta.relacionados) {
      if (!ids.has(r)) issues.push({ nivel: "erro", documento: d.path, mensagem: `relacionado "${r}" não existe` });
    }
    for (const s of SECTIONS[meta.tipo]) {
      const re = new RegExp(`^##\\s+${escapeRe(s.titulo)}\\s*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, "m");
      const m = re.exec(d.body);
      if (!m) {
        issues.push({ nivel: "aviso", documento: d.path, mensagem: `seção ausente: "${s.titulo}"` });
      } else if (!m[1]!.replace(/<!--[\s\S]*?-->/g, "").trim()) {
        issues.push({ nivel: "aviso", documento: d.path, mensagem: `seção vazia: "${s.titulo}"` });
      }
    }
    if (meta.status === "confirmado" && meta.origem === "inferido") {
      issues.push({ nivel: "aviso", documento: d.path, mensagem: "confirmado mas com origem 'inferido'" });
    }
    if (repoRoot) {
      for (const ev of meta.evidencias) {
        const file = ev.split("#")[0]!.replace(/:\d+(-\d+)?$/, "");
        try {
          await fs.access(path.resolve(repoRoot, file));
        } catch {
          issues.push({ nivel: "aviso", documento: d.path, mensagem: `evidência não encontrada no repositório: ${ev}` });
        }
      }
    }
  }
  return issues;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
